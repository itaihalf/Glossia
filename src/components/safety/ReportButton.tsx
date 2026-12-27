import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Flag } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { supabase } from '@/lib/supabase'
import { buildReport, reportSourceLabels, type ReportTarget } from '@/lib/reportSources'
import { cn } from '@/lib/utils'

const labels = {
  user: 'Report user',
  class: 'Report class',
  assignment: 'Report assignment',
  vocabulary: 'Report vocabulary list',
  story: 'Report story',
  draft: 'Report story draft',
  translation: 'Report translation',
}

const reasons = {
  unsafe: 'Dangerous or violent content',
  harassment: 'Hate or harassment',
  sexual: 'Sexual content',
  child_safety: 'Child safety concern',
  privacy: 'Personal information',
  spam: 'Spam or scams',
  inaccurate: 'Incorrect language or translation',
  other: 'Something else',
}

type ReportButtonProps = ReportTarget & { label?: string; compact?: boolean; className?: string }

export function ReportButton(props: ReportButtonProps) {
  const [open, setOpen] = useState(false)
  const label = props.label ?? labels[props.kind]
  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        className={cn(
          'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-gray-600 hover:bg-red-50 hover:text-red-700',
          props.compact ? 'h-9 w-9' : 'px-2 py-2',
          props.className,
        )}
        onClick={event => {
          event.stopPropagation()
          setOpen(true)
        }}
      >
        <Flag className="h-4 w-4" aria-hidden="true" />
        {!props.compact && label}
      </button>
      {open && createPortal(
        <ReportDialog target={props} onClose={() => setOpen(false)} />,
        document.body,
      )}
    </>
  )
}

export function ReportDialog({ target, onClose, client = supabase }: {
  target: ReportTarget
  onClose: () => void
  client?: typeof supabase
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [part, setPart] = useState(0)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  // Let the reporter choose the relevant passage without uploading an entire draft.
  const sections = useMemo(() => (
    target.excerpt?.trim().match(/[\s\S]{1,1000}/gu)?.map(text => text.trim()).filter(Boolean) ?? []
  ), [target.excerpt])
  const excerpt = sections[part]

  useEffect(() => {
    const element = dialog.current!
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => {
      element.close()
      document.body.style.overflow = previousOverflow
    }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (sending || !reason) return
    setSending(true)
    setError('')
    try {
      const { error } = await client.from('content_reports').insert(buildReport(target, reason, details, excerpt))
      if (error?.code === 'P0429') {
        setError('You’ve reached the hourly report limit. Please try again in an hour.')
      } else if (error?.code === 'P0404') {
        setError('This item is no longer available. Your report was not sent.')
      } else if (error) {
        throw error
      } else {
        setSent(true)
      }
    } catch {
      setError('Couldn’t send your report. Check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-3xl bg-white p-5 text-left text-sm text-gray-900 shadow-2xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault()
        if (!sending) onClose()
      }}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <h2 id={titleId} className="mb-3 text-lg font-bold">{sent ? 'Report sent' : labels[target.kind]}</h2>
      {sent ? (
        <>
          <p role="status" className="mb-4">Thank you. Your report is ready for the Glossia team to review.</p>
          <Button type="button" fullWidth onClick={onClose}>Done</Button>
        </>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-gray-600">
            Only the Glossia team can see your report. It includes your profile ID, the screen
            you reported from ({reportSourceLabels[target.source]}) and
            {excerpt ? ' the text shown below.' : ' a reference to the reported item.'}
          </p>
          {excerpt && (
            <div className="rounded-xl bg-gray-50 p-3">
              {sections.length > 1 && (
                <select
                  aria-label="Choose the passage to report"
                  value={part}
                  onChange={event => setPart(Number(event.target.value))}
                  className="mb-2 w-full rounded-lg border border-gray-200 bg-white p-2"
                >
                  {sections.map((_, i) => <option key={i} value={i}>Part {i + 1} of {sections.length}</option>)}
                </select>
              )}
              <p dir="auto" className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-start">{excerpt}</p>
            </div>
          )}
          <label className="block font-medium">
            What’s wrong?
            <select
              required
              value={reason}
              onChange={event => setReason(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-gray-200 bg-white p-3 font-normal"
            >
              <option value="" disabled>Choose a reason</option>
              {Object.entries(reasons).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          <label className="block font-medium">
            Details (optional)
            <textarea
              value={details}
              maxLength={500}
              rows={3}
              onChange={event => setDetails(event.target.value)}
              placeholder="Please leave out personal information."
              className="mt-1.5 w-full rounded-xl border border-gray-200 p-3 font-normal"
            />
          </label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>Cancel</Button>
            <Button type="submit" fullWidth loading={sending} disabled={!reason}>Send report</Button>
          </div>
        </form>
      )}
    </dialog>
  )
}
