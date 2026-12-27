import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { closeBiteAlerts, pushUnavailable, subscribeToBites } from '@/lib/bitePush'
import type { UserProfile } from '@/lib/types'

export type Bite = {
  id: number
  kind: 'fact' | 'news'
  topic: string
  language: string
  text: string
  english: string
  sourceName: string
  sourceUrl: string
}
export type BitePreferences = {
  content: 'both' | 'facts' | 'news' | 'off'
  length: 'short' | 'medium' | 'long'
  notificationTime: string
}
type Daily = {
  available: boolean
  date: string
  assignedId: number | null
  bite: Bite | null
  preferences: BitePreferences
  dismissed: boolean
  publicKey: string | null
  testPublicKey?: string
  pushEnabled: boolean
  loadError: string | null
}
const empty: Daily = {
  available: false, date: '', assignedId: null, bite: null, dismissed: false,
  preferences: { content: 'both', length: 'short', notificationTime: '14:00' },
  publicKey: null, pushEnabled: false, loadError: null,
}

async function request<T>(action: string, fields = {}, signal?: AbortSignal): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Please sign in again.')
  const response = await fetch('/.netlify/functions/bites', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
    body: JSON.stringify({ action, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...fields }),
  })
  const json = response.headers.get('content-type')?.includes('application/json')
    ? await response.json() : null
  // Vite alone serves no Netlify functions. Hide Bites until the service exists.
  if (action === 'today' && (response.status === 404 || (response.ok && !json) || json?.available === false)) {
    return empty as T
  }
  if (!response.ok || !json) throw new Error(json?.error || 'Bites are unavailable. Please try again.')
  return json
}

function localDay() {
  return new Date().toDateString()
}

export function useBites(profile: UserProfile) {
  const client = useQueryClient()
  const [day, setDay] = useState(localDay)
  const language = profile.current_learning_language
  const queryKey = ['bites', profile.id, day, language, profile.language_levels[language || ''], profile.interests]
  const query = useQuery({
    queryKey, enabled: !!language,
    queryFn: ({ signal }) => request<Daily>('today', {}, signal),
    retry: false, staleTime: 30_000, refetchOnWindowFocus: true,
  })
  const state = query.data || empty
  const testKey = import.meta.env.DEV ? state.testPublicKey : undefined
  useEffect(() => {
    const tomorrow = new Date()
    tomorrow.setHours(24, 0, 1, 0)
    const advance = () => {
      if (!document.hidden) setDay(localDay())
    }
    const timer = window.setTimeout(advance, tomorrow.getTime() - Date.now())
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'bite-dismissed') void client.invalidateQueries({ queryKey: ['bites', profile.id] })
    }
    document.addEventListener('visibilitychange', advance)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', advance)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [client, day, profile.id])

  async function update(action: string, fields: object) {
    await client.cancelQueries({ queryKey })
    const next = await request<Daily>(action, fields)
    client.setQueryData(queryKey, next)
    if (next.dismissed || next.preferences.content === 'off') void closeBiteAlerts().catch(() => {})
  }

  async function setPushEnabled(enabled: boolean) {
    if (enabled && !state.publicKey) throw new Error('Notifications aren’t configured yet.')
    try {
      const subscription = enabled ? await subscribeToBites(state.publicKey!) : null
      const { pushEnabled } = await request<{ pushEnabled: boolean }>(
        enabled ? 'subscribe' : 'unsubscribe', { subscription: subscription?.toJSON() },
      )
      client.setQueryData<Daily>(queryKey, current => current && { ...current, pushEnabled })
      if (!enabled) await closeBiteAlerts(true).catch(() => {})
    } catch (error) {
      if (error instanceof DOMException || error instanceof TypeError) {
        throw new Error('Could not change notifications. Check your browser permissions and connection.')
      }
      throw error
    }
  }

  async function sendTestPush() {
    if (!testKey || !state.bite) throw new Error('Show today’s Bite first.')
    const subscription = await subscribeToBites(testKey)
    await request('testPush', {
      id: state.bite.id, date: state.date, subscription: subscription.toJSON(),
    })
  }

  return {
    available: state.available || query.isLoading || query.isError,
    date: state.date, bite: state.bite, preferences: state.preferences, dismissed: state.dismissed,
    canRestore: state.dismissed && state.assignedId !== null && state.preferences.content !== 'off',
    pushEnabled: !testKey && state.pushEnabled, pushUnavailable: pushUnavailable(testKey || state.publicKey),
    sendTestPush: testKey ? sendTestPush : null,
    loading: query.isLoading, error: query.error?.message || state.loadError, retrying: query.isRefetching,
    retry: () => void query.refetch({ cancelRefetch: false }),
    setDismissed: (dismissed: boolean) => update('dismiss', { dismissed, id: state.assignedId, date: state.date }),
    savePreferences: (preferences: BitePreferences) => update('preferences', preferences),
    setPushEnabled,
  }
}
