import { supabase } from '@/lib/supabase'
import type { ActivitySnapshot } from '@/components/feedback/activity'

export interface TesterFeedbackInput {
  requestId: string
  category: 'bug' | 'idea' | 'confusing' | 'praise' | 'other'
  message: string
  expected?: string
  steps?: string
  contactOk: boolean
  screenshot?: Blob
  diagnostics?: Partial<ActivitySnapshot> & {
    screen: string, version: string, platform: string, errorRef?: string, includeActions?: true
  }
}

export function feedbackPayload(input: TesterFeedbackInput) {
  const details = input.diagnostics
  return {
    p_request_id: input.requestId,
    p_category: input.category,
    p_message: input.message.trim(),
    p_expected: input.category === 'bug' ? input.expected?.trim() || null : null,
    p_steps: input.category === 'bug' ? input.steps?.trim() || null : null,
    p_contact_ok: input.contactOk,
    p_has_screenshot: !!input.screenshot,
    p_diagnostics: details ? {
      screen: details.screen,
      version: details.version,
      platform: details.platform,
      ...(details.errorRef ? { errorRef: details.errorRef } : {}),
      ...(details.includeActions === true && {
        includeActions: true,
        ...(details.popup && { popup: details.popup }),
        ...(details.actions?.length && {
          actions: details.actions.slice(-5).map(({ action, at }) => ({ action, at })),
        }),
      }),
    } : null,
  }
}

export class ScreenshotUploadError extends Error {}

async function uploadScreenshot(owner: string, requestId: string, image: Blob) {
  if (!owner || image.type !== 'image/jpeg' || !image.size || image.size > 1_000_000) {
    throw new ScreenshotUploadError()
  }
  // The private endpoint derives the storage key from the signed-in user and
  // request ID. It also verifies identical bytes when retrying an upload.
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.user.id !== owner || !session.access_token) throw new ScreenshotUploadError()
    const response = await fetch('/.netlify/functions/tester-screenshot', {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'image/jpeg', 'X-Glossia-Feedback-ID': requestId },
      body: image,
    })
    if (!response.ok || (await response.json()).ok !== true) throw new ScreenshotUploadError()
  } catch {
    throw new ScreenshotUploadError()
  }
}

export async function submitFeedback(input: TesterFeedbackInput, ownerAuthId: string): Promise<void> {
  if (!ownerAuthId) throw new Error('Sign in to send feedback.')
  if (input.screenshot) await uploadScreenshot(ownerAuthId, input.requestId, input.screenshot)
  // The active account may have changed in another tab during an upload.
  const { data: { session } } = await supabase.auth.getSession()
  if (session?.user.id !== ownerAuthId) throw new Error('Sign in to send feedback.')
  const { error } = await supabase.rpc('submit_tester_feedback', feedbackPayload(input))
    .abortSignal(AbortSignal.timeout(15_000))
  if (error) throw new Error('Feedback could not be sent.')
}
