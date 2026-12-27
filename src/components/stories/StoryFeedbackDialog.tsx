import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, CheckCircle, Feather, Flame, Mountain, Sailboat, Target } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { difficultyOptions, saveStoryFeedback, type Difficulty } from '@/lib/storyFeedback'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

const symbols = {
  1: { Icon: Sailboat, color: 'bg-sky-100 text-sky-700' },
  2: { Icon: Feather, color: 'bg-teal-100 text-teal-700' },
  3: { Icon: Target, color: 'bg-emerald-100 text-emerald-700' },
  4: { Icon: Mountain, color: 'bg-amber-100 text-amber-800' },
  5: { Icon: Flame, color: 'bg-orange-100 text-orange-700' },
}

type Props = {
  storyId: string
  onDone: (outcome: 'skipped' | 'saved' | 'already-rated') => void
}

export function StoryFeedbackDialog({ storyId, onDone }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [score, setScore] = useState<Difficulty>()
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = dialog.current!
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => {
      element.close()
      document.body.style.overflow = previous
    }
  }, [])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!score || sending) return
    setSending(true)
    setFailed(false)
    try {
      onDone(await saveStoryFeedback(supabase, storyId, score, comment))
    } catch {
      setFailed(true)
      setSending(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={title}
      onCancel={event => {
        event.preventDefault()
        if (!sending) onDone('skipped')
      }}
      className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto overscroll-contain rounded-3xl bg-white px-5 py-4 text-left text-gray-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm">
      <form onSubmit={send}>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <CheckCircle className="h-4 w-4" aria-hidden="true" /> Story complete
        </div>
        <h2 id={title} className="mt-1.5 text-2xl font-bold tracking-tight">How was it?</h2>
        <fieldset disabled={sending} className="mt-1">
          <legend className="mb-3 text-sm text-gray-600">How difficult was this story for you?</legend>
          <div className="space-y-1.5">
            {difficultyOptions.map(({ score: value, label }) => {
              const { Icon, color } = symbols[value]
              const selected = value === score
              return (
                <label key={value} className="block cursor-pointer">
                  <input type="radio" className="peer sr-only" name="difficulty" value={value}
                    checked={selected} required onChange={() => setScore(value)} />
                  <span className={cn(
                    'flex min-h-12 items-center gap-3 rounded-xl border px-3 py-2 text-sm font-medium transition-colors',
                    'peer-focus-visible:ring-2 peer-focus-visible:ring-brand-600 peer-focus-visible:ring-offset-1',
                    selected ? 'border-brand-500 bg-brand-50 text-brand-900' : 'border-gray-200 hover:bg-gray-50',
                  )}>
                    <span className={cn('rounded-lg p-1.5', color)}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    {label}
                    <span aria-hidden="true" className={cn('ml-auto flex h-5 w-5 items-center justify-center rounded-full border',
                      selected ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-300')}>
                      {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
          <label className="mt-4 block text-sm font-medium">
            What did you think of the story? <span className="font-normal text-gray-500">(optional)</span>
            <textarea rows={2} maxLength={500} value={comment} onChange={e => setComment(e.target.value)}
              placeholder="What did you enjoy? Was anything boring or inaccurate?"
              className="mt-1.5 block w-full resize-y rounded-xl border border-gray-200 px-3 py-2 text-base font-normal focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" />
          </label>
          <div className="mt-1.5 flex justify-between gap-2 text-xs text-gray-500">
            <span>Only the Glossia team sees your feedback.</span>
            <span className="tabular-nums">{comment.length}/500</span>
          </div>
        </fieldset>
        {failed && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            Your story is complete. We couldn’t save your feedback. Try again or skip.
          </p>
        )}
        <div className="mt-3 flex items-center gap-2">
          <Button type="button" variant="ghost" disabled={sending} onClick={() => onDone('skipped')}>Skip</Button>
          <Button type="submit" className="flex-1 bg-brand-600 hover:bg-brand-700" disabled={!score} loading={sending}>
            {failed ? 'Try again' : 'Send feedback'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
