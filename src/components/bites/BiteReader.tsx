/// <reference lib="es2022.intl" />
import { useFeedbackAction, useFeedbackPopup } from '@/components/feedback/activity'
import { useEffect, useState } from 'react'
import { Check, Languages } from 'lucide-react'
import { WordPopupSheet } from '@/components/stories/WordPopupSheet'
import type { Bite } from '@/hooks/useBites'
import { useAddWord, useUpdateWordStatus, useWordBankItems } from '@/hooks/useWordBank'
import { useWordLookup, wordBankInput, type WordSelection } from '@/hooks/useWordLookup'
import { sentenceAt } from '@/lib/words'
import { isRTLLanguage } from '@/lib/utils'
import { BiteSheet } from './BiteSheet'

type Props = {
  bite: Bite
  profileId: string
  busy: boolean
  onDone: () => void
}

// Use locale-aware word boundaries, including for Japanese and Mandarin.
function words({ text, language }: Bite) {
  if (typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter(language, { granularity: 'word' }).segment(text))
  }
  let offset = 0
  return text.split(/([\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*)/u)
    .map((segment, position) => {
      const index = offset
      offset += segment.length
      return { segment, index, isWordLike: position % 2 === 1 }
    })
}

export function BiteReader({ bite, profileId, busy, onDone }: Props) {
  const [selection, setSelection] = useState<WordSelection | null>(null)
  const [showEnglish, setShowEnglish] = useState(false)
  const record = useFeedbackAction()
  return (
    <>
      <p lang={bite.language} dir={isRTLLanguage(bite.language) ? 'rtl' : 'ltr'}
        className="mt-1 text-lg leading-relaxed whitespace-pre-line break-words text-gray-800">
        {words(bite).map(({ segment, index, isWordLike }) => isWordLike ? (
          <button key={index} type="button" aria-haspopup="dialog"
            onClick={() => setSelection({ word: segment, sentence: sentenceAt(bite.text, index, bite.language) })}
            className="max-w-full rounded hover:bg-white/80 hover:text-brand-800 focus-visible:ring-2 focus-visible:ring-brand-500">
            {segment}
          </button>
        ) : segment)}
      </p>
      <p className="mt-1 text-xs text-gray-500">Tap a word to look it up.</p>
      {showEnglish && (
        <p lang="en" className="mt-2 rounded-xl bg-white/70 px-3 py-2 text-sm leading-relaxed text-gray-700">
          {bite.english}
        </p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2 text-sm font-semibold">
        <button type="button" className="flex min-h-11 items-center gap-1.5 text-brand-700 hover:underline"
          aria-expanded={showEnglish} onClick={() => {
            if (!showEnglish) record('translate_bite')
            setShowEnglish(value => !value)
          }}>
          <Languages className="h-4 w-4" />{showEnglish ? 'Hide English' : 'Translate'}
        </button>
        <button type="button" disabled={busy} onClick={onDone}
          className="flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-700 px-4 text-white hover:bg-brand-800 disabled:opacity-60">
          <Check className="h-4 w-4" />{busy ? 'Saving…' : 'Done'}
        </button>
      </div>
      {selection && (
        <BiteWord language={bite.language} profileId={profileId} selection={selection} onClose={() => setSelection(null)} />
      )}
    </>
  )
}

function BiteWord({ language, profileId, selection, onClose }: {
  language: string
  profileId: string
  selection: WordSelection
  onClose: () => void
}) {
  const { word } = selection
  const state = useWordLookup(profileId, language, selection)
  const record = useFeedbackAction()
  useFeedbackPopup('word_popup', state.phase !== 'closed')
  useEffect(() => {
    if (state.phase === 'result') record('translation_ready')
    if (state.phase === 'error') record('translation_failed')
  }, [record, state.phase])
  const { data: learning = [] } = useWordBankItems(profileId, language, 'learning')
  const { data: known = [] } = useWordBankItems(profileId, language, 'known')
  const add = useAddWord()
  const transfer = useUpdateWordStatus()
  const existing = state.phase === 'result' && [...learning, ...known].find(entry =>
    entry.base_form.toLowerCase() === state.baseForm.toLowerCase())

  return (
    <BiteSheet title={word} onClose={onClose} wordPopup>
      <WordPopupSheet
        reportSource="bite_word_popup"
        inDialog
        lang={language}
        state={state}
        onClose={onClose}
        existingStatus={existing ? existing.status : null}
        addState={add.isPending ? 'adding' : add.isSuccess ? 'added'
          : add.error?.message === 'DUPLICATE' ? 'duplicate' : add.isError ? 'error' : 'idle'}
        onAddToWordBank={() => {
          if (state.phase !== 'result') return
          record('save_word')
          add.mutate(wordBankInput(profileId, language, state), {
            onSuccess: () => record('word_saved'), onError: () => record('word_save_failed'),
          })
        }}
        transferState={transfer.isPending ? 'transferring' : transfer.isSuccess ? 'transferred' : transfer.isError ? 'error' : 'idle'}
        onTransferToLearning={() => existing && transfer.mutate({
          id: existing.id, userId: profileId, language, status: 'learning',
        })}
      />
    </BiteSheet>
  )
}
