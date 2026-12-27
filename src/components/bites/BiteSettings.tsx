import { useState } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import type { BitePreferences, useBites } from '@/hooks/useBites'
import { BiteSheet } from './BiteSheet'

type Props = {
  bites: ReturnType<typeof useBites>
  onClose: () => void
}

export function BiteSettings({ bites, onClose }: Props) {
  const { preferences, savePreferences, pushEnabled, pushUnavailable, setPushEnabled, sendTestPush } = bites
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draftTime, setDraftTime] = useState<string>()
  const [saved, setSaved] = useState(false)
  const [testSent, setTestSent] = useState(false)
  const savedTime = preferences.notificationTime ?? '14:00'
  const time = draftTime ?? savedTime
  const changed = time !== savedTime
  const off = preferences.content === 'off'
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone?.replace(/_/g, ' ')

  async function update(action: () => Promise<void>) {
    if (busy) return
    setError('')
    setSaved(false)
    setTestSent(false)
    setBusy(true)
    try {
      // Request notification permission directly in the user's button gesture.
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  // A time picker can emit several partial edits. Commit once on Save or Done,
  // without a blur request racing the next button click.
  function saveTime(close: boolean) {
    if (!changed || off) {
      if (close) onClose()
      return
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      setError('Choose an hour and minute for your daily notification.')
      return
    }
    void update(async () => {
      await savePreferences({ ...preferences, notificationTime: time })
      setDraftTime(undefined)
      setSaved(true)
      if (close) onClose()
    })
  }

  return (
    <BiteSheet title="Glossia Bites" onClose={onClose} busy={busy}>
      <p className="mb-4 text-sm text-gray-600">
        Get one short read a day based on the interests and level in your profile.
        News takes the place of a fact when there’s a matching update.
      </p>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block text-sm font-medium">
          What to show
          <select
            value={preferences.content}
            onChange={event => {
              const content = event.target.value as BitePreferences['content']
              void update(() => savePreferences({ ...preferences, content }))
            }}
            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-white p-3 text-base font-normal"
          >
            <option value="both">Fun facts and news</option>
            <option value="facts">Fun facts only</option>
            <option value="news">News only</option>
            <option value="off">Off</option>
          </select>
        </label>
        {!off && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Length</legend>
            <div className="flex gap-1 rounded-xl bg-gray-100 p-1">
              {(['short', 'medium', 'long'] as const).map(length => (
                <label key={length} className="flex-1">
                  <input type="radio" name="bite-length" className="peer sr-only"
                    checked={preferences.length === length}
                    onChange={() => void update(() => savePreferences({ ...preferences, length }))} />
                  <span className="block cursor-pointer rounded-lg py-2.5 text-center capitalize text-sm text-gray-600 peer-checked:bg-white peer-checked:shadow-sm peer-checked:font-semibold peer-checked:text-brand-700 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500">
                    {length}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="rounded-2xl bg-brand-50 p-4 space-y-2">
          <label htmlFor="bite-notification-time" className="flex items-center gap-2 font-semibold text-sm text-brand-900">
            <Bell className="h-4 w-4" /> Daily notification time
          </label>
          <input id="bite-notification-time" type="time" step={60} required disabled={off}
            value={time} aria-describedby="bite-notification-zone"
            onChange={event => {
              setDraftTime(event.target.value)
              setSaved(false)
              setError('')
            }}
            className="min-h-11 w-full min-w-0 rounded-xl border border-brand-200 bg-white px-3 py-2 text-base tabular-nums text-gray-900 disabled:opacity-60"
          />
          <p id="bite-notification-zone" className="text-xs text-gray-600">Local time{zone && ` (${zone})`}</p>
          {saved && <p role="status" className="text-sm font-medium text-emerald-800">Time saved for {savedTime}.</p>}
          <p className="text-xs text-gray-600">
            {off ? 'Notifications are paused when Bites are off.'
              : sendTestPush ? pushUnavailable || (bites.bite && !bites.dismissed
                ? 'Send one test to this browser. Daily delivery is off locally.'
                : bites.canRestore ? 'Choose View again on Home to test notifications.' : 'You need an active Bite to test notifications.')
              : pushEnabled ? 'Enabled on one device. Turn alerts off and back on to switch devices.'
                : pushUnavailable || (changed ? 'Save the time before turning on notifications.' : 'Turn on alerts to get your daily Bite on this device.')}
          </p>
          {!off && pushEnabled && pushUnavailable && <p className="text-xs text-gray-600">{pushUnavailable}</p>}
          {changed && !off && (
            <Button type="button" variant="secondary" fullWidth onClick={() => saveTime(false)}>Save time</Button>
          )}
          {sendTestPush && !off && !pushUnavailable && bites.bite && !bites.dismissed && (
            <Button type="button" variant="secondary" fullWidth onClick={() => void update(async () => {
              await sendTestPush()
              setTestSent(true)
            })}>
              Send test notification
            </Button>
          )}
          {testSent && <p role="status" className="text-xs text-brand-800">Test sent. Check this device’s notifications.</p>}
          {!sendTestPush && (pushEnabled || (!off && !pushUnavailable && !changed)) && (
            <Button type="button" variant="secondary" fullWidth onClick={() => void update(() => setPushEnabled(!pushEnabled))}>
              {pushEnabled ? 'Turn off notifications' : 'Turn on notifications'}
            </Button>
          )}
        </div>
      </fieldset>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <Button className="mt-5" loading={busy} fullWidth onClick={() => saveTime(true)}>{busy ? 'Saving…' : 'Done'}</Button>
    </BiteSheet>
  )
}
