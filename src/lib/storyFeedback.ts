import type { SupabaseClient } from '@supabase/supabase-js'

// Scores are stable across wording changes. Higher scores mean a harder read.
export const difficultyOptions = [
  { score: 1, label: 'Smooth cruise' },
  { score: 2, label: 'No big deal' },
  { score: 3, label: 'Sweet spot' },
  { score: 4, label: 'Fair challenge' },
  { score: 5, label: 'Tough enchilada' },
] as const
export type Difficulty = typeof difficultyOptions[number]['score']

export async function hasStoryFeedback(db: SupabaseClient, storyId: string, signal: AbortSignal) {
  // Row security permits reading just the current student's rated story IDs.
  const { data, error } = await db.from('story_feedback').select('story_id')
    .eq('story_id', storyId).abortSignal(signal).maybeSingle()
  if (error) throw error
  return !!data
}

export async function saveStoryFeedback(
  db: SupabaseClient, storyId: string, difficulty: Difficulty, comment: string,
) {
  const { error } = await db.from('story_feedback').insert({
    story_id: storyId, difficulty, comment: comment.trim() || null,
  }).abortSignal(AbortSignal.timeout(12_000))
  // A previous request may have succeeded even if its response was lost.
  if (error?.code === '23505') return 'already-rated'
  if (error) throw error
  return 'saved'
}
