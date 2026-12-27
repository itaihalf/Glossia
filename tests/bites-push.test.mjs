import assert from 'node:assert/strict'
import test from 'node:test'
import webpush from 'web-push'
import { config, sendBite } from '../netlify/functions/bites-push.mjs'
import { bitesDatabase } from '../netlify/lib/bites.js'

const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:test@example.test' }
const job = {
  user_id: 'profile', date: '2026-12-24', receipt: 'test-receipt',
  subscription: {
    endpoint: 'https://fcm.googleapis.com/fcm/send/offline',
    keys: { auth: Buffer.alloc(16, 1).toString('base64url'), p256dh: webpush.generateVAPIDKeys().publicKey },
  },
}
const daily = {
  date: job.date, timezone: 'UTC', push_enabled: true, language: 'el', level: 'beginner', length: 'short',
  bite: { id: 1, kind: 'fact', revision: 1, interests: ['animals'] },
}
const text = 'Το χταπόδι έχει τρεις καρδιές.'

async function run(t, {
  state = daily, current = true, status, subscription = job.subscription, canRetry = true,
  date = job.date, now = '2026-12-24T14:00:00Z',
} = {}) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const req = new Request(input, options)
    const url = new URL(req.url)
    const path = url.pathname.split('/').pop()
    calls.push({ path, method: req.method, query: Object.fromEntries(url.searchParams),
      args: req.body ? await req.json() : null })
    if (path === 'daily_bite') return Response.json(state)
    if (path === 'bite_variants') return Response.json([{ content: text, translation: 'An octopus has three hearts.' }])
    if (path === 'bite_state' && req.method === 'PATCH') {
      return Response.json(canRetry ? { user_id: job.user_id } : null)
    }
    if (path === 'bite_state') return Response.json(current ? [{ assigned_id: 1 }] : [])
    if (path === 'confirm_bite') return Response.json(true)
    if (path === 'bite_subscriptions') return new Response(null, { status: 204 })
    throw new Error('Unexpected request')
  })
  const db = bitesDatabase({ SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' })
  const attempts = []
  const outcome = await sendBite(db, { ...job, date, subscription }, vapid, AbortSignal.timeout(4000),
    async (sub, body, options) => {
      attempts.push({ sub, body: JSON.parse(body), options })
      if (status) throw Object.assign(new Error('Provider error'), { statusCode: status })
      // Exercise the real Web Push library without opening a connection.
      webpush.generateRequestDetails(sub, body, options)
    }, () => Date.parse(now))
  return { outcome, attempts, calls }
}

test('the scheduler checks every minute for custom local delivery times', () => {
  assert.equal(config.schedule, '* * * * *')
})

test('a scheduled alert sends the cached reading with one receipt and a finite lifetime', async t => {
  const { attempts, outcome, calls } = await run(t)
  assert.equal(outcome, 'sent')
  assert.deepEqual(calls.map(c => c.path), ['daily_bite', 'bite_variants', 'confirm_bite', 'bite_state'])
  assert.equal(calls.at(-1).query.push_receipt, 'eq.' + job.receipt)
  assert.equal(attempts.length, 1)
  assert.deepEqual(attempts[0].body, {
    title: 'Glossia · Did you know?', body: text, language: 'el', id: 1, date: job.date, receipt: job.receipt,
  })
  assert.equal(attempts[0].options.TTL, 14400)
  assert.equal(attempts[0].options.topic, 'glossia-bite')
})

test('a late fact expires at the student’s local midnight, rounding down to whole seconds', async t => {
  const { attempts } = await run(t, {
    state: { ...daily, timezone: 'Asia/Kathmandu' }, now: '2026-12-24T18:14:00.500Z',
  })
  assert.equal(attempts[0].options.TTL, 59)
})

test('an evening DST jump shortens the time until the next local day', async t => {
  // In Nuuk the clock jumped from 22:59:59 to 00:00:00 that night.
  const date = '2025-03-29'
  const { attempts } = await run(t, {
    state: { ...daily, date, timezone: 'America/Nuuk' }, date, now: '2025-03-30T00:57:00Z',
  })
  assert.equal(attempts[0].options.TTL, 180)
})

test('news expires at its own deadline if sooner than local midnight', async t => {
  const bite = { ...daily.bite, kind: 'news', expires_at: '2026-12-24T23:59:10Z' }
  const { attempts } = await run(t, { state: { ...daily, bite }, now: '2026-12-24T23:59:00Z' })
  assert.equal(attempts[0].options.TTL, 10)
})

test('preparation crossing midnight does not send or retry yesterday’s Bite', async t => {
  const { attempts, outcome, calls } = await run(t, {
    state: { ...daily, timezone: 'Asia/Jerusalem' }, now: '2026-12-24T22:00:00Z',
  })
  assert.equal(outcome, 'skipped')
  assert.equal(attempts.length, 0)
  assert.equal(calls.at(-1).path, 'bite_state')
})

for (const [label, state] of Object.entries({
  dismissed: { ...daily, dismissed: true, bite: null }, exhausted: { ...daily, bite: null },
  unsubscribed: { ...daily, push_enabled: false }, stale: { ...daily, date: '2026-12-25' },
})) {
  test('no notification for a ' + label + ' assignment', async t => {
    const { attempts, calls, outcome } = await run(t, { state })
    assert.equal(outcome, 'skipped')
    assert.equal(attempts.length, 0)
    assert.equal(calls.length, 1)
  })
}

test('an opt-out while translating cancels delivery', async t => {
  const { attempts, outcome } = await run(t, { current: false })
  assert.equal(outcome, 'skipped')
  assert.equal(attempts.length, 0)
})

test('a gone device removes only its matching subscription', async t => {
  const { calls, outcome } = await run(t, { status: 410 })
  assert.equal(outcome, 'expired')
  assert.equal(calls.at(-1).method, 'DELETE')
  assert.deepEqual(calls.at(-1).query, { user_id: 'eq.profile', endpoint: 'eq.' + job.subscription.endpoint })
})

test('a temporary failure schedules a retry for the same account and day', async t => {
  const { calls, outcome } = await run(t, { status: 503 })
  assert.equal(outcome, 'retry')
  const retry = calls.at(-1)
  assert.equal(retry.path, 'bite_state')
  assert.equal(retry.method, 'PATCH')
  assert.deepEqual(retry.query, {
    select: 'user_id', user_id: 'eq.profile', push_date: 'eq.' + job.date, push_receipt: 'eq.' + job.receipt,
    dismissed: 'eq.false', push_attempts: 'lt.3', retry_at: 'is.null',
  })
  assert.deepEqual(retry.args, { retry_at: '2026-12-24T14:02:00.000Z' })
})

test('a late failure after Done and View again cannot requeue the invalidated receipt', async t => {
  const { calls, outcome } = await run(t, { status: 503, canRetry: false })
  assert.equal(outcome, 'failed')
  assert.equal(calls.at(-1).query.push_receipt, 'eq.' + job.receipt)
})

test('the sender revalidates saved push targets', async t => {
  const { calls, attempts, outcome } = await run(t, {
    subscription: { ...job.subscription, endpoint: 'https://example.test/send' },
  })
  assert.equal(outcome, 'invalid')
  assert.equal(attempts.length + calls.length, 0)
})
