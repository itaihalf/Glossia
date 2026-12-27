// Stable screen names only. Never include a URL, a query string or user input.
export const reportSourceLabels = {
  story_reader: 'Story reader',
  bite_explore: 'Bite · Home card',
  word_popup: 'Story · Word translation',
  bite_word_popup: 'Bite · Word translation',
  word_bank: 'Word bank',
  add_word: 'Add word',
  flashcard: 'Flashcard',
  teacher_story_draft: 'Teacher story draft',
  user_card: 'User card',
  blocked_users: 'Blocked users',
  invite_student: 'Invite a student',
  class_member: 'Class member',
  class_invitation: 'Class invitation',
  class_detail: 'Class details',
  assignment: 'Assignment',
  vocabulary_list: 'Vocabulary list',
}

export type UserReportSource = 'user_card' | 'blocked_users' | 'invite_student' | 'class_member' | 'class_invitation' | 'class_detail'
export type WordReportSource = 'word_popup' | 'bite_word_popup'

type SavedItem = { targetId: string; excerpt?: never }
type Passage = { excerpt: string; targetId?: never }
export type ReportTarget =
  | (SavedItem & { kind: 'user'; source: UserReportSource })
  | (SavedItem & { kind: 'class'; source: 'class_invitation' | 'class_detail' })
  | (SavedItem & { kind: 'assignment'; source: 'assignment' })
  | (SavedItem & { kind: 'vocabulary'; source: 'vocabulary_list' })
  | (SavedItem & { kind: 'story'; source: 'story_reader' })
  | (Passage & { kind: 'draft'; source: 'teacher_story_draft' })
  | (Passage & { kind: 'translation'; source: WordReportSource | 'bite_explore' | 'word_bank' | 'add_word' | 'flashcard' })

export function buildReport(target: ReportTarget, reason: string, details: string, excerpt?: string) {
  return {
    kind: target.kind,
    source: target.source,
    target_id: target.targetId ?? null,
    reason,
    details: details.trim() || null,
    excerpt: excerpt || null,
  }
}
