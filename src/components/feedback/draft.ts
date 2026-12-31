import type { TesterFeedbackInput } from '@/lib/testerFeedback'

type Diagnostics = NonNullable<TesterFeedbackInput['diagnostics']>
type Fields = Pick<TesterFeedbackInput, 'category' | 'message' | 'contactOk' | 'screenshot'> & {
  expected: string
  steps: string
  shareDetails: boolean
}
export type Draft = Fields & {
  requestId: string
  status: 'editing' | 'sending' | 'failed' | 'sent'
}

// Only return fixed labels. Never include a class/story ID or a URL.
export function feedbackScreen(pathname: string, storyError: boolean) {
  const [, role, page, detail] = pathname.split('/')
  if (role !== 'student' && role !== 'teacher') return 'app'
  if (storyError) return role + '_story_error'
  switch (page) {
    case 'dashboard': return role + '_home'
    case 'profile': return role + '_profile'
    case 'stories': return role + (detail ? '_story_reader' : '_stories')
    case 'review': return role + '_review'
    case 'words': return role + '_word_bank'
    case 'classes': return role + (detail ? '_class_details' : '_classes')
    case 'word-lists': return role + '_word_lists'
    case 'assignments': return role + '_assignments'
    default: return 'app'
  }
}

export function feedbackPlatform(userAgent: string) {
  if (/Android/i.test(userAgent)) return 'Android'
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iOS'
  return 'Web'
}

export function newDraft(storyError: boolean): Draft {
  return {
    requestId: crypto.randomUUID(), status: 'editing', category: storyError ? 'bug' : 'other',
    message: '', expected: '', steps: '', contactOk: false, shareDetails: false,
  }
}

export function editDraft(draft: Draft, fields: Partial<Fields>): Draft {
  // A failed response may have reached the server. Only edited reports get a new ID.
  return { ...draft, ...fields, status: 'editing',
    requestId: draft.status === 'failed' ? crypto.randomUUID() : draft.requestId }
}

export function feedbackInput(draft: Draft, details: Diagnostics): TesterFeedbackInput {
  const { requestId, category, message, expected, steps, contactOk } = draft
  return {
    requestId, category, message: message.trim(), contactOk,
    ...(draft.screenshot && { screenshot: draft.screenshot }),
    ...(category === 'bug' && expected.trim() && { expected: expected.trim() }),
    ...(category === 'bug' && steps.trim() && { steps: steps.trim() }),
    ...(draft.shareDetails === true && {
      diagnostics: { ...details, ...((details.popup || details.actions?.length) && { includeActions: true as const }) },
    }),
  }
}
