import { useState, type FormEvent } from 'react'
import { CheckCircle } from 'lucide-react'
import { BiteSheet } from '@/components/bites/BiteSheet'
import { Button } from '@/components/ui/Button'
import { ScreenshotUploadError, submitFeedback } from '@/lib/testerFeedback'
import { prepareScreenshot } from './screenshot'
import { ScreenshotPicker } from './ScreenshotPicker'
import { version } from '../../../package.json'
import { editDraft, feedbackInput, feedbackPlatform, newDraft, type Draft } from './draft'
import { actionLabel, screenCode, type ActivitySnapshot } from './activity'
import labels from './labels.json'

const categories = {
  bug: ['Something broke', 'What happened?'],
  idea: ['Idea', 'What would make Glossia better?'],
  confusing: ['Something was confusing', 'Where did you get stuck?'],
  praise: ['Something I liked', 'What worked well for you?'],
  other: ['General feedback', 'What would you like us to know?'],
}

const field = 'mt-1 block w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-base font-normal focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100'

type Props = {
  ownerAuthId: string
  open: boolean
  screen: string
  snapshot?: ActivitySnapshot
  storyError: boolean
  errorRef?: string
  onClose: (keep: boolean) => void
}

export function FeedbackDialog({ ownerAuthId, open, screen, storyError, errorRef, snapshot, onClose }: Props) {
  const [draft, setDraft] = useState(() => newDraft(storyError))
  const [preparing, setPreparing] = useState(false)
  const [imageIssue, setImageIssue] = useState<'invalid' | 'upload'>()
  if (!open) return null

  const { category, message, expected, steps, shareDetails, contactOk, status } = draft
  const details = { screen, version, platform: feedbackPlatform(navigator.userAgent), ...snapshot,
    ...(storyError && errorRef && { errorRef }) }
  const sending = status === 'sending'
  const sent = status === 'sent'
  const hasDraft = !!(message.trim() || expected.trim() || steps.trim() || draft.screenshot)
  const busy = sending || preparing

  async function chooseScreenshot(file: File) {
    setImageIssue(undefined)
    setPreparing(true)
    try {
      const screenshot = await prepareScreenshot(file)
      setDraft(previous => editDraft(previous, { screenshot }))
    } catch {
      setImageIssue('invalid')
    } finally {
      setPreparing(false)
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!message.trim() || busy || sent) return
    setImageIssue(undefined)
    setDraft({ ...draft, status: 'sending' })
    try {
      await submitFeedback(feedbackInput(draft, details), ownerAuthId)
      setDraft({ ...draft, screenshot: undefined, status: 'sent' })
    } catch (error) {
      if (error instanceof ScreenshotUploadError) setImageIssue('upload')
      setDraft({ ...draft, status: 'failed' })
    }
  }

  // The same native dialog stack as Bites keeps focus and Escape inside this
  // sheet, including when opened over a failed story or an unsaved class draft.
  return (
    <BiteSheet title={sent ? 'Feedback sent' : 'Send feedback'} busy={busy}
      onClose={() => onClose(!sent && hasDraft)}>
      {sent ? (
        <div className="space-y-4">
          <p role="status" className="flex items-center gap-2 text-sm text-emerald-800">
            <CheckCircle aria-hidden="true" className="h-5 w-5" />
            Thanks! The Glossia team received your feedback.
          </p>
          <Button type="button" autoFocus fullWidth onClick={() => onClose(false)}>Done</Button>
        </div>
      ) : (
        <form onSubmit={send} className="space-y-4 text-sm">
          <fieldset disabled={busy} className="min-w-0 space-y-3 font-medium">
            <label className="block">
              Type of feedback
              <select className={field} value={category}
                onChange={e => setDraft(editDraft(draft, { category: e.target.value as Draft['category'] }))}>
                {Object.entries(categories).map(([value, [label]]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block">
              {categories[category][1]}
              <textarea className={field} rows={3} maxLength={2000} required value={message}
                onChange={e => setDraft(editDraft(draft, { message: e.target.value }))} />
            </label>
            {category === 'bug' && (
              <>
                <label className="block">
                  What did you expect? <span className="font-normal text-gray-500">(optional)</span>
                  <textarea className={field} rows={1} maxLength={500} value={expected}
                    onChange={e => setDraft(editDraft(draft, { expected: e.target.value }))} />
                </label>
                <label className="block">
                  Steps to reproduce <span className="font-normal text-gray-500">(optional)</span>
                  <textarea className={field} rows={2} maxLength={1000} value={steps}
                    onChange={e => setDraft(editDraft(draft, { steps: e.target.value }))} />
                </label>
              </>
            )}
            <p className="text-xs font-normal leading-relaxed text-gray-600">
              The Glossia owner sees your feedback and nickname. Reports are deleted after 90 days. Leave out passwords and private details.
            </p>
            {import.meta.env.VITE_TESTER_SCREENSHOTS_ENABLED === 'true' && (
              <ScreenshotPicker image={draft.screenshot} preparing={preparing} invalid={imageIssue === 'invalid'}
                choose={chooseScreenshot} remove={() => {
                  setImageIssue(undefined)
                  setDraft(editDraft(draft, { screenshot: undefined }))
                }} />
            )}
            <label className="flex items-start gap-2 rounded-xl bg-slate-50 p-3">
              <input className="mt-0.5 h-4 w-4 accent-brand-700" type="checkbox" checked={shareDetails}
                onChange={e => setDraft(editDraft(draft, { shareDetails: e.target.checked }))} />
              <span>
                Include app details
                <span className="mt-0.5 block text-xs font-normal text-gray-600">
                  <span>{labels.screens[screenCode(screen)]}</span>
                  {snapshot?.popup && ' · ' + labels.popups[snapshot.popup]} · {details.platform} · v{version}
                  {details.errorRef && <span className="mt-1 block break-all">Error reference {details.errorRef}</span>}
                  {!!snapshot?.actions.length && <span className="mt-1 block">
                    Includes up to five recent actions and their times. No typed text.
                  </span>}
                </span>
              </span>
            </label>
            {shareDetails && !!snapshot?.actions.length && (
              <ol aria-label="Recent actions to share" className="space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                {snapshot.actions.map(({ action, at }, index) => (
                  <li key={index} className="flex items-baseline gap-3">
                    <time className="shrink-0 tabular-nums text-slate-600" dateTime={at}>
                      {new Date(at).toLocaleTimeString('en-GB', { hour12: false })}
                    </time>
                    <span>{actionLabel(action)}</span>
                  </li>
                ))}
              </ol>
            )}
            <label className="flex items-center gap-2 px-3 py-1 font-normal">
              <input className="h-4 w-4 shrink-0 accent-brand-700" type="checkbox" checked={contactOk}
                onChange={e => setDraft(editDraft(draft, { contactOk: e.target.checked }))} />
              You can email me about this feedback.
            </label>
          </fieldset>
          {status === 'failed' && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
              {imageIssue === 'upload'
                ? 'The screenshot could not be uploaded. Try again or remove it to send just your feedback.'
                : "We couldn't confirm delivery. Your draft is still here. Check your connection and try again."}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => onClose(false)}>
              {hasDraft ? 'Discard' : 'Cancel'}
            </Button>
            <Button type="submit" className="flex-1 bg-brand-700 hover:bg-brand-800" loading={sending}
              disabled={!message.trim() || preparing}>
              {sending ? 'Sending…' : imageIssue === 'invalid' ? 'Send without screenshot' : status === 'failed' ? 'Try again' : 'Send feedback'}
            </Button>
          </div>
        </form>
      )}
    </BiteSheet>
  )
}
