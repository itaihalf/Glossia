import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Script } from 'node:vm'
import ts from 'typescript'

const { outputText } = ts.transpileModule(readFileSync(new URL('../src/lib/bitePush.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const { biteLinkSearch } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

const worker = new Script(readFileSync(new URL('../public/bites-sw.js', import.meta.url), 'utf8'), {
  filename: 'bites-sw.js',
})
const origin = 'https://glossia.test'
const assignment = { id: 17, date: '2026-12-24', receipt: '12345678-abcd-4321-9999-abcdefab1234' }
const payload = { ...assignment, title: 'Glossia Bites', body: 'Το χταπόδι έχει τρεις καρδιές.', language: 'el' }

// Run the actual worker with a fresh global scope for every test. No browser,
// push subscription, live API, or mutation of the Node test environment.
function browser({ windows = [], ok = true } = {}) {
  const handlers = new Map()
  const notifications = [], opened = [], requests = [], lifecycle = []
  const self = {
    location: { origin },
    addEventListener: (type, callback) => handlers.set(type, callback),
    skipWaiting: async () => lifecycle.push('skipWaiting'),
    registration: {
      showNotification: async (title, options) => notifications.push(structuredClone({ title, ...options })),
    },
    clients: {
      claim: async () => lifecycle.push('claim'),
      matchAll: async options => {
        assert.deepEqual(structuredClone(options), { type: 'window', includeUncontrolled: true })
        return windows
      },
      openWindow: async url => opened.push(url),
    },
  }
  const fetch = async (url, options) => {
    requests.push(structuredClone({ url, ...options }))
    return { ok }
  }
  worker.runInNewContext({ self, URL, fetch })

  async function dispatch(type, event = {}, expectedTasks = 1) {
    const tasks = []
    handlers.get(type)({ ...event, waitUntil: task => tasks.push(task) })
    assert.equal(tasks.length, expectedTasks, type + ' waitUntil tasks')
    await Promise.all(tasks)
  }
  async function push(data = payload) {
    await dispatch('push', { data: { json: () => data } })
    const note = notifications.at(-1)
    return { ...note, closed: false, close() { this.closed = true } }
  }
  return { dispatch, push, handlers, notifications, opened, requests, lifecycle }
}

test('installation claims clients without intercepting app requests', async () => {
  const { dispatch, lifecycle, handlers } = browser()
  await dispatch('install')
  await dispatch('activate')
  assert.deepEqual(lifecycle, ['skipWaiting', 'claim'])
  assert.equal(handlers.has('fetch'), false)
})

test('push preserves the target language, actions and receipt, replacing the previous Bite', async () => {
  const { dispatch, push, notifications } = browser()
  await dispatch('push', { data: null }, 0)
  assert.equal(notifications.length, 0)
  const first = await push()
  assert.equal(first.title, payload.title)
  assert.equal(first.body, payload.body)
  assert.equal(first.lang, 'el')
  assert.equal(first.dir, 'auto')
  assert.deepEqual(first.data, assignment)
  assert.deepEqual(first.actions.map(item => item.action), ['explore', 'dismiss'])
  const next = await push({ ...payload, id: 18, date: '2026-12-25' })
  assert.equal(first.tag, 'glossia-bite')
  assert.equal(next.tag, first.tag)
  assert.equal(next.data.id, 18)
})

function assertBiteLink(href) {
  const url = new URL(href)
  assert.equal(url.origin, origin)
  assert.equal(url.pathname, '/student/dashboard')
  assert.deepEqual(Object.fromEntries(url.searchParams), { bite: '1', item: '17', day: assignment.date })
  assert.ok(!href.includes(assignment.receipt))
  assert.equal(biteLinkSearch(biteLinkSearch(url.search)), url.search)
}

test('the login redirect only preserves complete Bite links and strips unrelated parameters', () => {
  const valid = '?bite=1&item=17&day=2026-12-24'
  assert.equal(biteLinkSearch(valid + '&next=https://example.test/&receipt=ignored'), valid)
  for (const invalid of ['', '?bite=1', '?item=17&day=2026-12-24', '?bite=1&item=17&day=bad',
    '?bite=1&item=0&day=2026-12-24', '?bite=1&item=17%26next%3Dexample&day=2026-12-24']) {
    assert.equal(biteLinkSearch(invalid), '')
  }
})

test('tapping the notification opens its assignment without navigating an active story', async () => {
  const story = { url: origin + '/student/stories/1', navigate: () => assert.fail('Interrupted reading') }
  const { dispatch, push, opened, requests } = browser({ windows: [story] })
  const notification = await push()
  await dispatch('notificationclick', { notification, action: '' })
  assert.equal(notification.closed, true)
  assert.equal(opened.length, 1)
  assertBiteLink(opened[0])
  assert.deepEqual(requests, [])
})

test('a test push can open the same Bite but can never dismiss it for the student', async () => {
  const { dispatch, push, opened, requests } = browser()
  const data = { ...payload, receipt: undefined }
  await dispatch('notificationclose', { notification: await push(data) })
  await dispatch('notificationclick', { notification: await push(data), action: 'dismiss' })
  assert.deepEqual(opened, [])
  await dispatch('notificationclick', { notification: await push(data), action: 'explore' })
  assertBiteLink(opened[0])
  assert.deepEqual(requests, [])
})

test('Explore navigates and focuses an open Home tab without posting a dismissal', async () => {
  let focused = false
  const home = {
    url: origin + '/student/dashboard?existing=1',
    navigate: async href => {
      assertBiteLink(href)
      return { focus: async () => { focused = true } }
    },
  }
  const { dispatch, push, opened, requests } = browser({ windows: [home] })
  await dispatch('notificationclick', { notification: await push(), action: 'explore' })
  assert.equal(focused, true)
  assert.deepEqual(opened, [])
  assert.deepEqual(requests, [])
})

test('Explore opens a new window if the existing Home tab vanishes', async () => {
  const home = { url: origin + '/student/dashboard', navigate: async () => null }
  const { dispatch, push, opened } = browser({ windows: [home] })
  await dispatch('notificationclick', { notification: await push(), action: 'explore' })
  assert.equal(opened.length, 1)
  assertBiteLink(opened[0])
})

for (const type of ['notificationclose', 'notificationclick']) {
  test(type + ' dismissal posts only the assignment receipt and refreshes all windows', async () => {
    const messages = []
    const windows = [1, 2].map(id => ({ postMessage: message => messages.push([id, message.type]) }))
    const { dispatch, push, opened, requests } = browser({ windows })
    const notification = await push()
    await dispatch(type, { notification, action: type === 'notificationclick' ? 'dismiss' : undefined })
    assert.equal(notification.closed, type === 'notificationclick')
    assert.equal(requests.length, 1)
    const { url, method, headers, body } = requests[0]
    assert.equal(url, '/.netlify/functions/bites')
    assert.equal(method, 'POST')
    assert.deepEqual(headers, { 'Content-Type': 'application/json' })
    assert.deepEqual(JSON.parse(body), { ...assignment, action: 'close' })
    assert.deepEqual(messages, [[1, 'bite-dismissed'], [2, 'bite-dismissed']])
    assert.deepEqual(opened, [])
  })
}

test('rejected dismissals do not tell Home that a Bite was dismissed', async () => {
  const windows = [{ postMessage: () => assert.fail('Unexpected dismissal message') }]
  const { dispatch, push, requests } = browser({ windows, ok: false })
  await dispatch('notificationclose', { notification: await push() })
  assert.equal(requests.length, 1)
})

test('clicks and closes for unrelated notifications have no side effects', async () => {
  const { dispatch, push, opened, requests } = browser()
  const notification = { ...await push(), tag: 'other' }
  await dispatch('notificationclick', { notification, action: 'explore' }, 0)
  await dispatch('notificationclose', { notification }, 0)
  assert.equal(notification.closed, false)
  assert.deepEqual(requests, [])
  assert.deepEqual(opened, [])
})
