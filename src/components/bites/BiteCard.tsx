import { useFeedbackAction, useFeedbackPopup } from '@/components/feedback/activity'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ExternalLink, Lightbulb, Newspaper, SlidersHorizontal } from 'lucide-react'
import { ReportButton } from '@/components/safety/ReportButton'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useBites } from '@/hooks/useBites'
import { INTERESTS } from '@/lib/constants'
import type { UserProfile } from '@/lib/types'
import { cn } from '@/lib/utils'
import { BiteReader } from './BiteReader'
import { BiteSettings } from './BiteSettings'

export function BiteCard({ profile }: { profile: UserProfile }) {
  const bites = useBites(profile)
  const { available, bite, date, dismissed, setDismissed, loading, error, retry, preferences } = bites
  const [params, setParams] = useSearchParams()
  const [settings, setSettings] = useState(false)
  const record = useFeedbackAction()
  useFeedbackPopup('bite_settings', settings)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const region = useRef<HTMLElement>(null)
  const active = dismissed || preferences.content === 'off' ? null : bite

  // Opening a notification should bring the assigned card into view, once.
  useEffect(() => {
    if (params.get('bite') !== '1' || !available || loading || error) return
    if (active && (!params.has('item') || params.get('item') === String(active.id)) &&
        (!params.has('day') || params.get('day') === date)) {
      region.current?.focus({ preventScroll: true })
      region.current?.scrollIntoView({ block: 'center' })
    }
    const next = new URLSearchParams(params)
    next.delete('bite')
    next.delete('item')
    next.delete('day')
    setParams(next, { replace: true })
  }, [active, available, loading, error, params, setParams, date])

  useEffect(() => { setActionError('') }, [date, preferences.content, dismissed])

  async function changeCompletion(done: boolean) {
    if (busy) return
    setActionError('')
    setBusy(true)
    try {
      await setDismissed(done)
      record(done ? 'finish_bite' : 'reopen_bite')
      // Both actions replace the focused button. Keep keyboard navigation here.
      region.current?.focus({ preventScroll: true })
    } catch (err) {
      setActionError(err instanceof Error && !(err instanceof TypeError)
        ? err.message : 'Could not update today’s Bite. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!available) return null

  const news = active?.kind === 'news'
  const topic = INTERESTS.find(item => item.value === active?.topic)
  const Icon = news ? Newspaper : Lightbulb
  const settingsButton = (
    <button type="button" aria-label="Glossia Bites settings" aria-haspopup="dialog" title="Glossia Bites settings"
      onClick={() => setSettings(true)} disabled={busy || loading}
      className={cn('inline-flex items-center justify-center gap-2 h-11 text-gray-600 hover:text-brand-800 rounded-xl',
        active || bites.canRestore ? 'w-11 hover:bg-white/70' : 'text-sm font-medium')}>
      <SlidersHorizontal className="w-4 h-4" />
      {!active && !bites.canRestore && 'Glossia Bites'}
    </button>
  )

  return (
    <section ref={region} aria-label="Glossia Bites" tabIndex={-1} className="rounded-2xl focus-visible:ring-2 focus-visible:ring-brand-500 outline-none">
      {active ? (
        <article className={cn('rounded-2xl border px-4 pt-1 pb-3',
          news ? 'bg-brand-50 border-brand-100' : 'bg-amber-50 border-amber-200/80')}>
          <div className="flex items-center -mr-3">
            <span className={cn('rounded-lg p-1.5 mr-2', news ? 'bg-brand-100 text-brand-800' : 'bg-amber-100 text-amber-800')}>
              <Icon className="w-4 h-4" />
            </span>
            <p className="text-xs text-gray-600 mr-auto">
              <span className="font-semibold text-gray-800">{news ? 'News' : 'Fun fact'}</span>
              {topic && <> · {topic.label}</>}
            </p>
            {active.sourceUrl.startsWith('https://') && (
              <a href={active.sourceUrl} target="_blank" rel="noopener noreferrer"
                aria-label={`Source · ${active.sourceName || 'Read more'}`} title={active.sourceName || 'Source'}
                className="grid h-11 w-11 place-items-center rounded-xl text-gray-600 hover:bg-white/70 hover:text-brand-800">
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            <ReportButton kind="translation" source="bite_explore" compact className="h-11 w-11"
              excerpt={[active.text, active.english].join('\n')} />
            {settingsButton}
          </div>
          <h2 className="mt-1 font-bold text-gray-900">{news ? 'In the news' : 'Did you know?'} {topic?.emoji}</h2>
          <BiteReader key={[active.id, active.language, preferences.length, date].join(':')}
            bite={active} profileId={profile.id} busy={busy} onDone={() => void changeCompletion(true)} />
        </article>
      ) : bites.canRestore ? (
        <div className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-white py-1 pl-4 pr-1 text-sm">
          <span role="status" className="flex items-center gap-2 mr-auto font-medium text-gray-700">
            <Check className="h-4 w-4 text-emerald-700" />
            <span><span className="sr-only">Completed </span>Today’s Bite</span>
          </span>
          <button type="button" className="min-h-11 font-semibold text-brand-700 hover:underline" disabled={busy}
            onClick={() => void changeCompletion(false)}>
            {busy ? 'Opening…' : 'View again'}
          </button>
          {settingsButton}
        </div>
      ) : (
        <div className="flex items-center justify-between -my-2">
          {settingsButton}
          {loading && <LoadingSpinner size="sm" />}
        </div>
      )}
      {error && bites.retrying ? (
        <div role="status" className="flex items-center gap-2 min-h-11 text-sm text-gray-600">
          <LoadingSpinner size="sm" /> Preparing today’s Bite…
        </div>
      ) : error && (
        <div role="alert" className="flex items-center justify-between gap-2 text-sm text-red-700">
          {error}
          <button type="button" className="min-h-11 shrink-0 font-semibold text-brand-700" onClick={retry}>Retry</button>
        </div>
      )}
      {actionError && <p role="alert" className="mt-2 text-sm text-red-700">{actionError}</p>}
      {settings && <BiteSettings bites={bites} onClose={() => setSettings(false)} />}
    </section>
  )
}
