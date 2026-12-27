const workerUrl = '/bites-sw.js'

// Only carry the worker's assignment through login. Never forward an
// arbitrary destination or any other parameters from an incoming URL.
export function biteLinkSearch(search: string) {
  const query = new URLSearchParams(search)
  const item = query.get('item') ?? ''
  const day = query.get('day') ?? ''
  if (query.get('bite') !== '1' || !/^[1-9]\d{0,9}$/.test(item) || !/^\d{4}-\d\d-\d\d$/.test(day)) return ''
  return '?bite=1&item=' + item + '&day=' + day
}

export function pushUnavailable(key: string | null): string | null {
  if (!key) return 'Daily notifications aren’t configured yet.'
  if (!window.isSecureContext) return 'Open Glossia over HTTPS to turn on notifications.'
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (ios && !window.matchMedia('(display-mode: standalone)').matches) {
    return 'On iPhone or iPad, choose Share → Add to Home Screen, then open Glossia from there.'
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'This browser doesn’t support web push. You can still read Bites on Home.'
  }
  return Notification.permission === 'denied'
    ? 'Allow notifications for Glossia in your browser settings, then try again.'
    : null
}

export async function subscribeToBites(key: string): Promise<PushSubscription> {
  // This must run directly in a user gesture. Never ask on page load.
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications were not enabled. You can still read Bites on Home.')
  await navigator.serviceWorker.register(workerUrl)
  const registration = await navigator.serviceWorker.ready
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/')
  const applicationServerKey = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  const existing = await registration.pushManager.getSubscription()
  if (existing) {
    const buffer = existing.options.applicationServerKey
    const currentKey = buffer && new Uint8Array(buffer)
    if (currentKey && currentKey.length === applicationServerKey.length &&
      applicationServerKey.every((b, i) => b === currentKey[i])) return existing
    await existing.unsubscribe()
  }
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
}

// Signing out of a shared browser should only deactivate this device.
export async function signOutPushDevice(token: string) {
  const endpoint = await closeBiteAlerts(true)
  if (!endpoint) return
  await fetch('/.netlify/functions/bites', {
    method: 'POST', signal: AbortSignal.timeout(2500),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action: 'signOutDevice', endpoint }),
  })
}

export async function closeBiteAlerts(unsubscribe = false): Promise<string | undefined> {
  if (!('serviceWorker' in navigator)) return
  const registration = await navigator.serviceWorker.getRegistration('/')
  if (!registration?.active || new URL(registration.active.scriptURL).pathname !== workerUrl) return
  if (registration.getNotifications) {
    const notifications = await registration.getNotifications({ tag: 'glossia-bite' })
    notifications.forEach(n => n.close())
  }
  if (unsubscribe && registration.pushManager) {
    const current = await registration.pushManager.getSubscription()
    if (current) {
      await current.unsubscribe()
      return current.endpoint
    }
  }
}
