import { useEffect, type ReactNode } from 'react'
import { X, BookPlus, Check, AlertCircle, RotateCcw, Volume2 } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/Button'
import { ReportButton } from '@/components/safety/ReportButton'
import type { WordReportSource } from '@/lib/reportSources'
import { cn } from '@/lib/utils'
import { pronounceWord } from '@/lib/tts'
import { exampleMatch, sameWordForm } from '@/lib/wordExample'

// ─── Types passed in ─────────────────────────────────────────────────────────

export type WordLookupState =
  | { phase: 'closed' }
  | { phase: 'loading'; word: string }
  | {
      phase: 'result'
      word: string
      baseForm: string
      translation: string
      encounteredTranslation: string
      pos: string
      example: string
      exampleSource: string
      exampleTranslation: string
    }
  | { phase: 'error'; word: string; message: string }

export type AddState = 'idle' | 'adding' | 'added' | 'duplicate' | 'error'
export type TransferState = 'idle' | 'transferring' | 'transferred' | 'error'

interface WordPopupSheetProps {
  reportSource: WordReportSource
  // A native dialog already handles Escape, including after a button is disabled.
  inDialog?: boolean
  state: WordLookupState
  addState: AddState
  onClose: () => void
  onAddToWordBank: () => void
  existingStatus: 'learning' | 'known' | null
  transferState: TransferState
  onTransferToLearning: () => void
  lang?: string
}

function Pronunciation({ word, lang }: { word: string; lang?: string }) {
  if (!lang) return null
  return (
    <button
      type="button" aria-label={`Pronounce ${word}`} title={`Pronounce ${word}`}
      onClick={() => pronounceWord(word, lang).catch(() => {})}
      className="-my-1 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-black/5 hover:text-brand-700"
    >
      <Volume2 className="h-[18px] w-[18px]" />
    </button>
  )
}

function ExampleLine({ text, phrase, lang }: { text: string; phrase: string; lang?: string }) {
  const match = exampleMatch(text, phrase, lang)
  return (
    <p lang={lang} dir="auto" className="text-sm leading-relaxed text-gray-600">
      {match ? <>{match.before}<strong className="font-semibold text-gray-900">{match.word}</strong>{match.after}</> : text}
    </p>
  )
}

function WordResult({ state, lang, reportSource }: {
  state: Extract<WordLookupState, { phase: 'result' }>
  lang?: string
  reportSource: WordReportSource
}) {
  const showForm = !sameWordForm(state.word, state.baseForm, lang)
  return (
    <div className="break-words">
      <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
        <div className="flex items-center min-w-0">
          <bdi lang={lang} className="min-w-0 text-2xl font-bold text-gray-900">{state.baseForm}</bdi>
          <Pronunciation word={state.baseForm} lang={lang} />
        </div>
        {state.pos && (
          <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600">{state.pos}</span>
        )}
      </div>
      <p lang="en" className="mt-0.5 text-[17px] font-semibold text-brand-700">{state.translation}</p>
      <div className="mt-4 mb-1 rounded-xl bg-brand-50 px-3.5 py-3">
        <p className="text-xs uppercase font-semibold tracking-wide text-gray-500">In this sentence</p>
        {showForm && (
          <div className="mt-1 mb-2 flex flex-wrap items-center gap-y-1 text-[17px] font-semibold">
            <div className="flex min-w-0 items-center">
              <bdi lang={lang} className="min-w-0 text-gray-900">{state.word}</bdi>
              <Pronunciation word={state.word} lang={lang} />
            </div>
            <span lang="en" className="min-w-0 text-brand-700">
              <span aria-hidden="true" className="mr-2 font-normal text-gray-500">—</span>{state.encounteredTranslation}
            </span>
          </div>
        )}
        <div className={showForm ? '' : 'mt-2'}>
          <ExampleLine text={state.exampleSource} phrase={state.word} lang={lang} />
          <ExampleLine text={state.exampleTranslation} phrase={state.encounteredTranslation} lang="en" />
        </div>
      </div>
      <ReportButton
        kind="translation" source={reportSource} className="-ml-2 min-h-10"
        excerpt={[
          `${state.baseForm} (${state.pos}) — ${state.translation}`,
          showForm && `${state.word} — ${state.encounteredTranslation}`,
          state.example,
        ].filter(Boolean).join('\n')}
      />
    </div>
  )
}

// ─── Component ───────────────────────────────────────────────────────────────

export function WordPopupSheet({ state, addState, onClose, onAddToWordBank, existingStatus, transferState, onTransferToLearning, lang, inDialog = false, reportSource }: WordPopupSheetProps) {
  const open = state.phase !== 'closed'

  // Lock scroll when open
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [open])

  useEffect(() => {
    if (!open || inDialog) return
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [open, onClose, inDialog])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center pt-[10vh] px-4">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />

      <div className="relative w-full max-w-[440px] max-h-[80dvh] overflow-y-auto bg-white rounded-2xl shadow-2xl px-5 pt-4 pb-5">
        {/* Header row */}
        <div className="flex items-center justify-between mb-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
            {state.phase === 'loading' ? 'Looking up…' : 'Word'}
          </p>
          <button onClick={onClose} aria-label="Close word lookup" className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ── Loading ───────────────────────────────────────────────────────── */}
        {state.phase === 'loading' && (
          <div className="flex items-center gap-3 py-4">
            <LoadingSpinner size="sm" />
            <span className="text-gray-600 font-medium">&ldquo;{state.word}&rdquo;</span>
          </div>
        )}

        {/* ── Result ────────────────────────────────────────────────────────── */}
        {state.phase === 'result' && (
          <div className="space-y-1.5">
            <WordResult state={state} lang={lang} reportSource={reportSource} />

            {/* Action area: depends on word's existing status */}
            {addState !== 'idle' ? (
              <AddButton addState={addState} onClick={onAddToWordBank} />
            ) : existingStatus === 'learning' ? (
              <div className="flex items-center gap-2 py-2 px-3 rounded-xl bg-blue-50 text-blue-700 text-sm font-medium">
                <Check className="w-4 h-4 shrink-0" />
                Already in the learning list
              </div>
            ) : existingStatus === 'known' ? (
              <TransferButton transferState={transferState} onClick={onTransferToLearning} />
            ) : (
              <AddButton addState={addState} onClick={onAddToWordBank} />
            )}
          </div>
        )}

        {/* ── Error ─────────────────────────────────────────────────────────── */}
        {state.phase === 'error' && (
          <div className="flex gap-2 py-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <p className="text-sm text-red-600">{state.message}</p>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Transfer button ──────────────────────────────────────────────────────────

function TransferButton({ transferState, onClick }: { transferState: TransferState; onClick: () => void }) {
  if (transferState === 'transferred') {
    return (
      <div className="flex items-center gap-2 py-2 px-3 rounded-xl bg-emerald-50 text-emerald-700 text-sm font-medium">
        <Check className="w-4 h-4 shrink-0" />
        Moved to learning list!
      </div>
    )
  }

  return (
    <Button
      fullWidth
      variant="secondary"
      disabled={transferState === 'transferring'}
      onClick={onClick}
    >
      {transferState === 'transferring' ? (
        <><LoadingSpinner size="sm" /> Moving…</>
      ) : transferState === 'error' ? (
        'Could not transfer — try again'
      ) : (
        <><RotateCcw className="w-4 h-4" /> Transfer back to learning?</>
      )}
    </Button>
  )
}

// ─── Add button states ────────────────────────────────────────────────────────

function AddButton({ addState, onClick }: { addState: AddState; onClick: () => void }) {
  const states: Record<AddState, { label: ReactNode; variant: 'primary' | 'secondary'; disabled: boolean }> = {
    idle:      { label: <><BookPlus className="w-4 h-4" /> Add to Word Bank</>,      variant: 'primary',   disabled: false },
    adding:    { label: <><LoadingSpinner size="sm" /> Adding…</>,                   variant: 'secondary', disabled: true },
    added:     { label: <><Check className="w-4 h-4" /> Added!</>,                   variant: 'secondary', disabled: true },
    duplicate: { label: <><Check className="w-4 h-4" /> Already in Word Bank</>,     variant: 'secondary', disabled: true },
    error:     { label: 'Could not add — try again',                                 variant: 'secondary', disabled: false },
  }

  const s = states[addState]

  return (
    <Button
      fullWidth
      variant={s.variant}
      disabled={s.disabled}
      onClick={onClick}
      className={cn(addState === 'added' || addState === 'duplicate'
        ? 'text-emerald-700 border-emerald-200 bg-emerald-50'
        : ''
      )}
    >
      {s.label}
    </Button>
  )
}
