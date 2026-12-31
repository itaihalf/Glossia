import { supabase } from '@/lib/supabase'

export interface TesterFeedbackInput {
  requestId: string
  category: 'bug' | 'idea' | 'confusing' | 'praise' | 'other'
  message: string
  expected?: string
  steps?: string
  contactOk: boolean
  diagnostics?: { screen: string, version: string, platform: string, errorRef?: string }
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
    p_has_screenshot: false,
    p_diagnostics: details ? {
      screen: details.screen,
      version: details.version,
      platform: details.platform,
      ...(details.errorRef ? { errorRef: details.errorRef } : {}),
    } : null,
  }
}

export async function submitFeedback(input: TesterFeedbackInput, ownerAuthId: string): Promise<void> {
  if (!ownerAuthId) throw new Error('Sign in to send feedback.')
  const { error } = await supabase.rpc('submit_tester_feedback', feedbackPayload(input))
    .abortSignal(AbortSignal.timeout(15_000))
  if (error) throw new Error('Feedback could not be sent.')
}
