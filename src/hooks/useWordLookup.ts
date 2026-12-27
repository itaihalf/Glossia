import { skipToken, useQuery } from '@tanstack/react-query'
import type { WordLookupState } from '@/components/stories/WordPopupSheet'
import type { AddWordInput } from './useWordBank'
import { normalizeWord } from '@/lib/ai'
import { sameWordForm } from '@/lib/wordExample'

export type WordSelection = { word: string; sentence: string }

// Both readers save the dictionary pair for flashcards. The original form
// stays available for highlighting and in the bilingual example.
export function wordBankInput(
  profileId: string, language: string, result: Extract<WordLookupState, { phase: 'result' }>,
): AddWordInput {
  return {
    user_id: profileId, language, word: result.baseForm, base_form: result.baseForm,
    translation: result.translation, example_sentence: result.example || null,
    encountered_forms: sameWordForm(result.word, result.baseForm, language) ? [] : [result.word],
  }
}

// Key both readers by the actual sentence. Closing the popup or choosing
// another word also detaches it from results still arriving for an earlier tap.
export function useWordLookup(
  profileId: string | undefined, language: string | undefined, selection: WordSelection | null,
): WordLookupState {
  const { data, error } = useQuery({
    queryKey: ['word-lookup', profileId, language, selection],
    queryFn: selection && language
      ? () => normalizeWord(selection.word, language, selection.sentence)
      : skipToken,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  })
  if (!selection || !language) return { phase: 'closed' }
  const { word } = selection
  if (data) return {
    phase: 'result', word, baseForm: data.base_form, translation: data.translation,
    encounteredTranslation: data.encountered_translation, pos: data.part_of_speech, example: data.example_sentence,
    exampleSource: data.example_source, exampleTranslation: data.example_translation,
  }
  if (error) return { phase: 'error', word, message: error.message || 'Could not look up this word.' }
  return { phase: 'loading', word }
}
