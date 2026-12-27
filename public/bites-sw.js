// Notifications only. Never intercept requests or cache authenticated lessons.
const tag = 'glossia-bite'
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

self.addEventListener('push', event => {
  if (!event.data) return
  const { title, body, language, id, date, receipt } = event.data.json()
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, lang: language, dir: 'auto', icon: '/glossia-192.png',
    data: { id, date, receipt },
    actions: [{ action: 'explore', title: 'Explore' }, { action: 'dismiss', title: 'Dismiss' }],
  }))
})

async function dismiss(notification) {
  // Local test notifications have no dismissal receipt and must never hide a Bite.
  if (!notification.data?.receipt) return
  const response = await fetch('/.netlify/functions/bites', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...notification.data, action: 'close' }),
  })
  if (!response.ok) return
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const client of windows) client.postMessage({ type: 'bite-dismissed' })
}

self.addEventListener('notificationclose', event => {
  if (event.notification.tag === tag) event.waitUntil(dismiss(event.notification))
})

async function openBite({ id, date }) {
  const url = new URL('/student/dashboard', self.location.origin)
  url.searchParams.set('bite', '1')
  url.searchParams.set('item', String(id))
  url.searchParams.set('day', date)
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const home = windows.find(client => new URL(client.url).pathname === url.pathname)
  if (home && 'navigate' in home) {
    const target = await home.navigate(url.href)
    if (target) return target.focus()
  }
  return self.clients.openWindow(url.href)
}

self.addEventListener('notificationclick', event => {
  const note = event.notification
  if (note.tag !== tag) return
  note.close()
  event.waitUntil(event.action === 'dismiss' ? dismiss(note) : openBite(note.data))
})
