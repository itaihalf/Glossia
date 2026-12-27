import assert from 'node:assert/strict'
import test from 'node:test'
import bites from '../netlify/functions/bites.js'
import { octopus, sampleWord } from '../dev/bite-samples.mjs'

const { Request, Response } = globalThis
const env = {
  SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'offline-service',
  OPENAI_API_KEY: 'offline-openai', OPENAI_TRANSLATION_MODEL: 'offline-model',
  VAPID_PRIVATE_KEY: 'offline-private', VAPID_PUBLIC_KEY: 'offline-public',
  VAPID_SUBJECT: 'mailto:test@example.test',
}
const profileId = 'student-profile'
const date = '2026-12-24'
const state = {
  date, mode: 'both', length: 'short', language: 'el', level: 'beginner',
  interests: ['science'], push_enabled: false, dismissed: false, assigned_id: 1,
  bite: {
    id: 1, kind: 'fact', revision: 2, interests: ['animals', 'science'],
    content: 'An octopus has three hearts.', source_name: 'Museum', source_url: 'https://museum.example.test/fact',
  },
}
const variant = { content: 'Το χταπόδι έχει τρεις καρδιές.', translation: state.bite.content }
const cacheKey = { bite_id: 1, revision: 2, language: 'el', level: 'beginner', length: 'short' }

const auth = ['GET /auth/v1/user', { id: 'auth-id' }]
const profile = ['GET /rest/v1/user_profiles', [{ id: profileId }]]
const daily = ['POST /rest/v1/rpc/daily_bite', state]
const hidden = [daily[0], { ...state, dismissed: true, bite: null }]
const consume = ['PATCH /rest/v1/bite_state', { user_id: profileId }]
const cached = ['GET /rest/v1/bite_variants', [variant]]
const confirm = ['POST /rest/v1/rpc/confirm_bite', true]
const check = ['POST /v1/moderations', { results: [{ flagged: false }] }]
const completionFor = pairs => ['POST /v1/chat/completions', () => {
  const event = JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ pairs }) } }] })
  return new Response('data: ' + event + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}]
const completion = completionFor([variant])

// Run the real handler, Supabase client and lesson pipeline against an ordered
// HTTP transcript. Check the transcript outside the handler so a caught request
// failure cannot turn an unexpected outbound call into a passing negative test.
async function invoke(t, body, transcript, token = 'session') {
  const [step] = await invokeSequence(t, [body], transcript, token)
  return step
}

async function invokeSequence(t, bodies, transcript, token = 'session') {
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  const calls = [], logs = []
  t.mock.method(console, 'error', (...args) => logs.push(args))
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const req = new Request(input, options)
    const url = new URL(req.url)
    const entry = transcript[calls.length]
    calls.push({
      route: req.method + ' ' + url.pathname, origin: url.origin,
      query: Object.fromEntries(url.searchParams), authorization: req.headers.get('authorization'),
      body: req.body ? await req.json() : null,
    })
    if (!entry) return Response.json({ message: 'Unexpected call' }, { status: 400 })
    const [, response, status = 200] = entry
    return typeof response === 'function' ? response() : Response.json(response, { status })
  })
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const steps = []
  for (const body of bodies) {
    const start = calls.length
    const response = await bites(new Request('https://example.test/api/bites', {
      method: 'POST', headers, body: JSON.stringify(body),
    }))
    const data = await response.json()
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.doesNotMatch(JSON.stringify([data, logs]), /offline-service|offline-openai|offline-private/)
    steps.push({ status: response.status, data, calls: calls.slice(start), logs })
  }
  assert.deepEqual(calls.map(call => call.route), transcript.map(([route]) => route))
  for (const call of calls) {
    const ai = call.route.startsWith('POST /v1/')
    assert.equal(call.origin, ai ? 'https://api.openai.com' : env.SUPABASE_URL)
    if (call.route === auth[0]) assert.equal(call.authorization, 'Bearer ' + token)
  }
  return steps
}

test('Bites rejects a missing token without querying the database', async t => {
  const { status } = await invoke(t, { action: 'today' }, [], null)
  assert.equal(status, 401)
})

test('Bites rejects an expired session before looking up a profile', async t => {
  const { status } = await invoke(t, { action: 'today' }, [[auth[0], { message: 'Expired' }, 401]])
  assert.equal(status, 401)
})

test('Bites requires an onboarded student profile belonging to the session', async t => {
  const { status, calls } = await invoke(t, { action: 'today' }, [auth, [profile[0], []]])
  assert.equal(status, 403)
  assert.deepEqual(calls[1].query, {
    select: 'id', auth_user_id: 'eq.auth-id', account_type: 'eq.student', onboarding_complete: 'eq.true',
  })
})

test('today reuses the exact cached revision for the server-selected student, topic and language', async t => {
  const { status, calls, data } = await invoke(t, {
    action: 'today', timezone: 'Europe/Athens', user_id: 'someone-else', language: 'es', level: 'advanced',
  }, [auth, profile, daily, cached, confirm])
  assert.equal(status, 200)
  assert.deepEqual(calls[2].body, { p_user_id: profileId, p_timezone: 'Europe/Athens' })
  assert.deepEqual(calls[3].query, {
    select: 'content,translation', bite_id: 'eq.1', revision: 'eq.2',
    language: 'eq.el', level: 'eq.beginner', length: 'eq.short',
  })
  assert.deepEqual(calls[4].body, { p_user_id: profileId, p_bite_id: 1, p_date: date })
  assert.deepEqual(data.bite, {
    id: 1, kind: 'fact', language: 'el', topic: 'science', text: variant.content,
    english: variant.translation, sourceName: state.bite.source_name, sourceUrl: state.bite.source_url,
  })
  assert.equal(data.publicKey, env.VAPID_PUBLIC_KEY)
})

test('a cache miss checks the source and output before caching and confirming', async t => {
  const { data, calls } = await invoke(t, { action: 'today', prompt: 'CLIENT_TEXT' }, [
    auth, profile, daily, [cached[0], []], check, completion, check, ['POST /rest/v1/bite_variants', null], confirm,
  ])
  assert.match(calls[4].body.input, /Greek at CEFR A2/)
  assert.ok(calls[4].body.input.includes(state.bite.content))
  assert.doesNotMatch(calls[4].body.input, /CLIENT_TEXT/)
  assert.equal(calls[5].body.model, env.OPENAI_TRANSLATION_MODEL)
  assert.equal(calls[5].body.messages[1].content, calls[4].body.input)
  assert.deepEqual(JSON.parse(calls[6].body.input), { pairs: [variant] })
  assert.deepEqual(calls[7].body, { ...cacheKey, ...variant })
  assert.equal(data.bite.text, variant.content)
})

for (const [length, pairs] of Object.entries(octopus)) {
  test(length + ' retains every matching sentence in both languages under its own cache key', async t => {
    const expected = {
      content: pairs.map(pair => pair.content).join(' '),
      translation: pairs.map(pair => pair.translation).join(' '),
    }
    const { data, calls } = await invoke(t, { action: 'preferences', content: 'both', length }, [
      auth, profile, [daily[0], { ...state, length }], [cached[0], []], check, completionFor(pairs), check,
      ['POST /rest/v1/bite_variants', null], confirm,
    ])
    assert.equal(calls[2].body.p_length, length)
    assert.equal(calls[3].query.length, 'eq.' + length)
    const format = calls[5].body.response_format
    assert.equal(format.type, 'json_schema')
    assert.equal(format.json_schema.strict, true)
    const list = format.json_schema.schema.properties.pairs
    const bounds = { short: [1, 1], medium: [2, 2], long: [3, 4] }
    assert.deepEqual([list.minItems, list.maxItems], bounds[length])
    assert.deepEqual(list.items.required, ['content', 'translation'])
    assert.equal(list.items.additionalProperties, false)
    assert.deepEqual(calls[7].body, { ...cacheKey, length, ...expected })
    assert.equal(data.bite.text, expected.content)
    assert.equal(data.bite.english, expected.translation)
    assert.equal(data.bite.id, state.bite.id)
    for (const word of expected.content.match(/\p{L}+/gu)) {
      assert.ok(sampleWord(word, length).translation, 'Missing sample meaning for ' + word)
    }
  })
}

test('a length mismatch retries once, then caches and confirms only the corrected Bite', async t => {
  const { data, calls } = await invoke(t, { action: 'today' }, [
    auth, profile, daily, [cached[0], []], check, completionFor(octopus.long), check,
    check, completion, check, ['POST /rest/v1/bite_variants', null], confirm,
  ])
  assert.match(calls[7].body.input, /under 70 characters/)
  assert.deepEqual(calls[10].body, { ...cacheKey, ...variant })
  assert.equal(data.loadError, null)
  assert.equal(data.bite.text, variant.content)
})

for (const [label, length, pairs, retry = false] of [
  ['Multiple source sentences returned for Short', 'short', octopus.long, true],
  ['Oversized Short', 'short', [{ ...variant, content: 'α'.repeat(121) }], true],
  ['Short English for Medium', 'medium', [variant, { content: octopus.medium[1].content }]],
  ['Medium returned as Long', 'long', octopus.medium, true],
  ['Repeated English', 'medium', [variant, { ...octopus.medium[1], translation: variant.translation }]],
  ['Repeated text', 'long', [...octopus.medium, { ...octopus.long[2], content: variant.content }]],
]) {
  test(label + ' is rejected before caching or marking the Bite seen', async t => {
    const { data } = await invoke(t, { action: 'today' }, [
      auth, profile, [daily[0], { ...state, length }], [cached[0], []], check, completionFor(pairs), check,
      ...(retry ? [check, completionFor(pairs), check] : []),
    ])
    assert.equal(data.bite, null)
    assert.match(data.loadError, retry ? /selected length/ : /incomplete or repeated/)
  })
}

test('another worker filling the same cache entry wins a race consistently', async t => {
  const existing = { ...variant, content: 'Τα χταπόδια έχουν τρεις καρδιές.' }
  const { data } = await invoke(t, { action: 'today' }, [
    auth, profile, daily, [cached[0], []], check, completion, check,
    ['POST /rest/v1/bite_variants', { code: '23505' }, 409], [cached[0], existing], confirm,
  ])
  assert.equal(data.bite.text, existing.content)
})

test('blocked output never reaches the cache, learner or seen bitset', async t => {
  const { status, data, logs } = await invoke(t, { action: 'today' }, [
    auth, profile, daily, [cached[0], []], check, completion, [check[0], { results: [{ flagged: true }] }],
  ])
  assert.equal(status, 200)
  assert.equal(data.bite, null)
  assert.ok(data.loadError)
  assert.deepEqual(data.preferences, { content: 'both', length: 'short', notificationTime: '14:00' })
  assert.doesNotMatch(JSON.stringify([data, logs]), /χταπόδι|octopus/)
})

test('a card dismissed during preparation is not returned', async t => {
  const { data } = await invoke(t, { action: 'today' }, [auth, profile, daily, cached, [confirm[0], false]])
  assert.equal(data.bite, null)
  assert.equal(data.loadError, null)
})

test('Done consumes today’s push slot, cancels pending retries and skips generation', async t => {
  const { data, calls } = await invoke(t, { action: 'dismiss', id: 1, date, dismissed: true, user_id: 'other' }, [
    auth, profile, daily, consume,
  ])
  assert.deepEqual(calls[2].body, { p_user_id: profileId })
  assert.deepEqual(calls[3].query, {
    select: 'user_id', user_id: 'eq.' + profileId, assigned_on: 'eq.' + date, assigned_id: 'eq.1', dismissed: 'eq.false',
  })
  assert.deepEqual(calls[3].body, { dismissed: true, push_date: date, push_receipt: null, retry_at: null })
  assert.equal(data.dismissed, true)
  assert.equal(data.bite, null)
})

test('restoring after a refresh reuses today’s exact cached Bite across another refresh', async t => {
  const visible = [auth, profile, daily, cached, confirm]
  const today = { action: 'today' }
  const id = state.assigned_id
  const [first, dismissed, reopened, restored, refreshed] = await invokeSequence(t, [
    today, { action: 'dismiss', id, date, dismissed: true }, today,
    { action: 'dismiss', id, date, dismissed: false }, today,
  ], [...visible, auth, profile, daily, consume, auth, profile, hidden,
    auth, profile, hidden, consume, daily, cached, confirm, ...visible])

  for (const step of [first, dismissed, reopened, restored, refreshed]) {
    assert.equal(step.status, 200)
    assert.equal(step.data.assignedId, id)
    assert.equal(step.data.date, date)
    assert.equal(step.data.loadError, null)
  }
  for (const step of [dismissed, reopened]) {
    assert.equal(step.data.dismissed, true)
    assert.equal(step.data.bite, null)
  }
  assert.deepEqual(reopened.calls[2].body, { p_user_id: profileId })
  assert.equal(restored.calls[3].query.dismissed, 'eq.true')
  assert.deepEqual(restored.calls[3].body, dismissed.calls[3].body)
  assert.deepEqual(restored.calls[4].body, {
    p_user_id: profileId, p_bite_id: reopened.data.assignedId, p_dismissed: false,
  })
  assert.equal(first.data.bite.text, variant.content)
  assert.equal(first.data.bite.english, variant.translation)
  for (const step of [restored, refreshed]) {
    assert.equal(step.data.dismissed, false)
    assert.deepEqual(step.data.bite, first.data.bite)
    assert.deepEqual(step.calls.at(-2).query, first.calls[3].query)
    assert.deepEqual(step.calls.at(-1).body, { p_user_id: profileId, p_bite_id: id, p_date: date })
  }
})

test('View again across midnight reports the changed day', async t => {
  const { status } = await invoke(t, { action: 'dismiss', id: 1, date, dismissed: false }, [
    auth, profile, hidden, consume, [daily[0], { code: 'P0409' }, 400],
  ])
  assert.equal(status, 409)
})

test('Done and View again reject stale IDs and dates before writing any push state', async t => {
  for (const dismissed of [true, false]) {
    for (const item of [{ id: 1, date: '2026-12-23' }, { id: 2, date }]) {
      const { status } = await invoke(t, { action: 'dismiss', dismissed, ...item }, [auth, profile, daily])
      assert.equal(status, 409)
    }
  }
})

test('a concurrent change between loading and saving cannot complete the wrong Bite', async t => {
  const { status } = await invoke(t, { action: 'dismiss', id: 1, date, dismissed: true }, [
    auth, profile, daily, [consume[0], null],
  ])
  assert.equal(status, 409)
})

test('View again explains unavailable content and leaves the assignment collapsed', async t => {
  const { status, data, calls } = await invoke(t, { action: 'dismiss', id: 1, date, dismissed: false }, [
    auth, profile, hidden, consume, [daily[0], { ...state, mode: 'news', bite: null }], hidden,
  ])
  assert.equal(status, 409)
  assert.match(data.error, /expired or no longer matches your settings/)
  assert.deepEqual(calls.at(-1).body, { p_user_id: profileId, p_bite_id: 1, p_dismissed: true })
})

test('news-only preferences can return an empty day without generating a fact', async t => {
  const { calls, data } = await invoke(t, { action: 'preferences', content: 'news', length: 'medium' }, [
    auth, profile, [daily[0], { ...state, mode: 'news', length: 'medium', notification_time: '08:37', assigned_id: null, bite: null }],
  ])
  assert.deepEqual(calls[2].body, { p_user_id: profileId, p_mode: 'news', p_length: 'medium' })
  assert.deepEqual(data.preferences, { content: 'news', length: 'medium', notificationTime: '08:37' })
  assert.equal(data.assignedId, null)
  assert.equal(data.bite, null)
  assert.equal(data.loadError, null)
})

for (const notificationTime of ['00:00', '16:37', '23:59']) {
  test('preferences save ' + notificationTime + ' at minute precision without changing today’s Bite', async t => {
    const preferences = { content: 'both', length: 'short', notificationTime }
    const { calls, data } = await invoke(t, { action: 'preferences', ...preferences }, [
      auth, profile, [daily[0], { ...state, notification_time: notificationTime }], cached, confirm,
    ])
    assert.deepEqual(calls[2].body, {
      p_user_id: profileId, p_mode: 'both', p_length: 'short', p_notification_time: notificationTime,
    })
    assert.deepEqual(data.preferences, preferences)
    assert.equal(data.bite.id, state.bite.id)
    assert.equal(data.pushEnabled, false)
  })
}

for (const notificationTime of ['24:00', '12:60', '7:30', '12:30:00', null, 1400]) {
  test('an invalid notification time (' + notificationTime + ') never reaches the database function', async t => {
    const { status } = await invoke(t, {
      action: 'preferences', content: 'both', length: 'short', notificationTime,
    }, [auth, profile])
    assert.equal(status, 400)
  })
}

test('an invalid time zone never reaches the scheduler state', async t => {
  const { status } = await invoke(t, { action: 'today', timezone: 'Invalid/Zone' }, [auth, profile])
  assert.equal(status, 400)
})

const keys = { auth: Buffer.alloc(16, 1).toString('base64url'), p256dh: Buffer.alloc(65, 4).toString('base64url') }
test('subscribe rejects a non-push host before storing the subscription', async t => {
  const subscription = { endpoint: 'https://example.test/notifications/1', keys }
  const { status } = await invoke(t, { action: 'subscribe', subscription }, [auth, profile])
  assert.equal(status, 400)
})

test('the public server cannot send a local test notification', async t => {
  const { status } = await invoke(t, { action: 'testPush', id: 1, date }, [auth, profile])
  assert.equal(status, 400)
})

test('subscribe stores only the browser subscription against the authenticated student', async t => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys }
  const { calls, data } = await invoke(t, {
    action: 'subscribe', subscription: { ...subscription, extra: 'ignored' }, user_id: 'someone-else',
    timezone: 'Asia/Jerusalem',
  }, [auth, profile, daily, ['POST /rest/v1/rpc/set_bite_subscription', null]])
  assert.deepEqual(calls[2].body, { p_user_id: profileId, p_timezone: 'Asia/Jerusalem' })
  assert.deepEqual(calls[3].body, { p_user_id: profileId, p_subscription: subscription })
  assert.deepEqual(data, { pushEnabled: true })
})

test('sign-out only removes this device for the authenticated account', async t => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test'
  const { calls, status } = await invoke(t, { action: 'signOutDevice', endpoint },
    [auth, profile, ['DELETE /rest/v1/bite_subscriptions', null]])
  assert.equal(status, 200)
  assert.deepEqual(calls[2].query, { user_id: 'eq.' + profileId, endpoint: 'eq.' + endpoint })
})

test('a worker can dismiss only the matching notification with its single-use receipt', async t => {
  const receipt = 'c730dfda-4c81-4b43-818d-00dc9a05e9fb'
  const { data, calls } = await invoke(t, { action: 'close', id: 1, date, receipt }, [
    ['PATCH /rest/v1/bite_state', null],
  ], null)
  assert.deepEqual(calls[0].query, {
    push_receipt: 'eq.' + receipt, assigned_id: 'eq.1', assigned_on: 'eq.' + date, push_date: 'eq.' + date,
  })
  assert.deepEqual(calls[0].body, { dismissed: true, push_receipt: null })
  assert.deepEqual(data, { ok: true })
})

test('a worker cannot dismiss without a receipt', async t => {
  const { status } = await invoke(t, { action: 'close', id: 1, date }, [], null)
  assert.equal(status, 400)
})
