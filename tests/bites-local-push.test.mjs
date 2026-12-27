import assert from 'node:assert/strict'
import test from 'node:test'
import webpush from 'web-push'
import { createClient } from '@supabase/supabase-js'
import { localTestKeys, sendLocalTest } from '../netlify/lib/bite-test.js'

const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:test@example.test' }
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/offline',
  keys: { auth: Buffer.alloc(16, 2).toString('base64url'), p256dh: webpush.generateVAPIDKeys().publicKey },
}
const input = { id: 17, date: '2026-12-25', subscription, user_id: 'ignored', body: 'ignored' }

function runDb(rows) {
  const requests = []
  const db = createClient('https://offline.invalid', 'offline', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, options) => {
      const req = new Request(input, options)
      const url = new URL(req.url)
      requests.push([req.method, url.pathname, Object.fromEntries(url.searchParams)])
      return Response.json(rows)
    } },
  })
  return { db, requests }
}

test('test keys are unavailable on a published host or a cross-origin request', async t => {
  const before = process.env.NETLIFY_DEV
  t.after(() => {
    if (before === undefined) delete process.env.NETLIFY_DEV
    else process.env.NETLIFY_DEV = before
  })
  const here = 'http://127.0.0.1:8889'
  const remote = 'https://glossia.example'
  const check = (host, origin) => localTestKeys(new Request(host, { headers: { origin } }))
  process.env.NETLIFY_DEV = 'false'
  assert.equal(await check(here, here), null)
  process.env.NETLIFY_DEV = 'true'
  assert.equal(await check(remote, here), null)
  assert.equal(await check(here, remote), null)
})

test('test push uses the signed-in assignment, makes one read and never enrolls the browser', async () => {
  const { db, requests } = runDb([{ assigned_id: input.id, assigned_on: input.date }])
  const deliveries = []
  const ok = await sendLocalTest(db, 'me', input, vapid, (target, data, options) => {
    // Exercise real encryption and request construction without contacting a provider.
    webpush.generateRequestDetails(target, data, options)
    deliveries.push({ target, data: JSON.parse(data), ttl: options.TTL })
  })
  assert.equal(ok, true)
  assert.deepEqual(requests, [['GET', '/rest/v1/bite_state', {
    select: 'assigned_id,assigned_on', user_id: 'eq.me', assigned_id: 'eq.17', dismissed: 'eq.false',
  }]])
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0].ttl, 60)
  assert.deepEqual(deliveries[0].target, subscription)
  assert.equal(deliveries[0].data.id, input.id)
  assert.equal(deliveries[0].data.date, input.date)
  assert.equal(deliveries[0].data.receipt, undefined)
  assert.doesNotMatch(JSON.stringify(deliveries[0].data), /ignored/)
})

test('a dismissed, stale or untrusted test target gets no push', async () => {
  const send = () => assert.fail('Unexpected notification')
  for (const rows of [[], [{ assigned_id: 17, assigned_on: '2026-12-24' }]]) {
    assert.equal(await sendLocalTest(runDb(rows).db, 'me', input, vapid, send), false)
  }
  const unsafe = { ...subscription, endpoint: 'https://example.test/' }
  assert.equal(await sendLocalTest(null, 'me', { ...input, subscription: unsafe }, vapid, send), false)
})
