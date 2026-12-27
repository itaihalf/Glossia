import assert from 'node:assert/strict'
import test from 'node:test'
import generate from '../netlify/edge-functions/generate.js'

const { Request, Response, ReadableStream, TextEncoder } = globalThis

function openAIStream() {
  const frames = ['{"title":"Η ', 'γάτα"}'].map(content =>
    'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
  )
  const bytes = new TextEncoder().encode(frames.join('') + 'data: [DONE]\n\n')
  // Split a UTF-8 character across network chunks as well as splitting the JSON across events.
  const split = bytes.findIndex(byte => byte >= 128) + 1
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split))
      controller.enqueue(bytes.slice(split))
      controller.close()
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}

function moderation(flagged = false) {
  return Response.json({ results: [{ flagged }] })
}

async function invoke(t, selector, overrides = {}, {
  check = () => moderation(), completion = openAIStream,
} = {}) {
  const env = { OPENAI_API_KEY: 'offline-test', ...overrides }
  const previous = globalThis.Deno
  globalThis.Deno = { env: { get: key => env[key] } }
  t.after(() => {
    if (previous === undefined) delete globalThis.Deno
    else globalThis.Deno = previous
  })

  const requests = [], checks = [], logs = []
  t.mock.method(console, 'error', (...args) => { logs.push(args) })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const payload = JSON.parse(options.body)
    if (url === 'https://api.openai.com/v1/moderations') {
      checks.push(payload)
      return check(checks.length)
    }
    assert.equal(url, 'https://api.openai.com/v1/chat/completions')
    requests.push(payload)
    return completion()
  })
  const response = await generate(new Request('https://example.test/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Return JSON', responseFormat: 'json_object', ...selector }),
  }))
  const text = await response.text()
  // Fail even if the host catches an exception that includes confidential text.
  assert.doesNotMatch(JSON.stringify(logs), /offline-test|Return JSON|PRIVATE/)
  return { response, text, requests, checks }
}

const overrides = { OPENAI_STORY_MODEL: 'story-test', OPENAI_TRANSLATION_MODEL: 'word-test' }
test('public generation ignores a client-provided output schema', async t => {
  const { requests } = await invoke(t, {
    purpose: 'translation', serverSchema: { name: 'client' }, response_format: { type: 'json_schema' },
  })
  assert.deepEqual(requests[0].response_format, { type: 'json_object' })
})

for (const [purpose, legacyModel, configured] of [
  ['story', 'gpt-5-mini', 'story-test'],
  ['translation', 'gpt-5-nano', 'word-test'],
]) {
  for (const selector of [{ purpose }, { model: legacyModel }]) {
    const name = selector.purpose ?? selector.model
    test(`${name} defaults to Luna and streams Unicode JSON`, async t => {
      const { response, text, requests, checks } = await invoke(t, selector)
      assert.equal(response.status, 200)
      assert.deepEqual(JSON.parse(text), { title: 'Η γάτα' })
      assert.deepEqual(checks, [
        { model: 'omni-moderation-latest', input: 'Return JSON' },
        { model: 'omni-moderation-latest', input: '{"title":"Η γάτα"}' },
      ])
      assert.equal(requests.length, 1)
      assert.equal(requests[0].messages[0].role, 'system')
      assert.deepEqual(requests[0].messages[1], { role: 'user', content: 'Return JSON' })
      assert.equal(requests[0].model, 'gpt-6-luna')
      assert.equal(requests[0].reasoning_effort, purpose === 'translation' ? 'low' : undefined)
      assert.equal(requests[0].stream, true)
      assert.deepEqual(requests[0].response_format, { type: 'json_object' })
    })

    test(`${name} uses the configured ${purpose} model`, async t => {
      const { response, requests } = await invoke(t, selector, overrides)
      assert.equal(response.status, 200)
      assert.deepEqual(requests.map(request => request.model), [configured])
      assert.equal(requests[0].reasoning_effort, undefined)
    })
  }
}

test('blank overrides fall back to Luna and clients cannot set the upstream model', async t => {
  const { requests } = await invoke(t, { purpose: 'story', model: 'other' }, { OPENAI_STORY_MODEL: '  ' })
  assert.deepEqual(requests.map(request => request.model), ['gpt-6-luna'])
})

for (const selector of [{ purpose: 'other' }, { model: 'other' }, { purpose: 'other', model: 'gpt-5-mini' }]) {
  test(`rejects ${JSON.stringify(selector)} before contacting OpenAI`, async t => {
    const { response, requests, checks } = await invoke(t, selector)
    assert.equal(response.status, 400)
    assert.equal(requests.length, 0)
    assert.equal(checks.length, 0)
  })
}

test('flagged prompts never reach the generator', async t => {
  const { response, text, requests, checks } = await invoke(t, { purpose: 'story' }, {}, {
    check: () => moderation(true),
  })
  assert.equal(response.status, 422)
  assert.match(JSON.parse(text).error, /safety check/)
  assert.equal(requests.length, 0)
  assert.equal(checks.length, 1)
})

test('upstream credential and error details stay out of responses and logs', async t => {
  const { response, text, checks } = await invoke(t, { purpose: 'story' }, {}, {
    completion: () => new Response('PRIVATE offline-test', { status: 401 }),
  })
  assert.equal(response.status, 502)
  assert.doesNotMatch(text, /PRIVATE|offline-test/)
  assert.equal(checks.length, 1)
})

function stream(content, end = 'data: [DONE]\n\n') {
  const delta = JSON.stringify({ choices: [{ delta: { content } }] })
  return new Response('data: ' + delta + '\n\n' + end)
}

for (const [purpose, responseFormat, answer] of [
  ['story', 'json_object', '{"title":"PRIVATE \\u03b1"}'],
  ['translation', 'json_object', '{"translation":"PRIVATE"}'],
  ['translation', undefined, 'PRIVATE'],
]) {
  test(`blocked ${purpose} output (${responseFormat ?? 'plain text'}) never leaves the edge`, async t => {
    t.mock.method(globalThis, 'setInterval', callback => { callback() })
    const { text, checks } = await invoke(t, { purpose, responseFormat }, {}, {
      check: index => moderation(index === 2),
      completion: () => stream(answer),
    })
    assert.equal(checks.length, 2)
    assert.equal(checks[1].input, responseFormat ? JSON.stringify(JSON.parse(answer)) : answer)
    assert.ok(text.startsWith(' \u001e'))
    assert.match(text, /safety check/)
    assert.doesNotMatch(text, /PRIVATE/)
  })
}

for (const [name, check] of [
  ['missing verdict', () => Response.json({ results: [{}] })],
  ['invalid verdict', () => moderation('false')],
  ['failure status', () => new Response('PRIVATE', { status: 503 })],
  ['network failure', () => { throw new Error('PRIVATE') }],
]) {
  test(`${name} during input moderation prevents generation`, async t => {
    const first = await invoke(t, { purpose: 'translation' }, {}, { check })
    assert.equal(first.response.status, 503)
    assert.equal(first.requests.length, 0)
    assert.match(JSON.parse(first.text).error, /unavailable/)
    assert.doesNotMatch(first.text, /PRIVATE/)
  })

  test(`${name} during output moderation prevents release of content`, async t => {
    const last = await invoke(t, { purpose: 'translation' }, {}, {
      check: index => index === 1 ? moderation() : check(),
    })
    assert.equal(last.checks.length, 2)
    assert.ok(last.text.startsWith('\u001e'))
    assert.match(last.text, /unavailable/)
    assert.doesNotMatch(last.text, /PRIVATE|γάτα/)
  })
}

for (const [name, completion] of [
  ['truncated SSE', () => stream('{"title":"PRIVATE"}', '')],
  ['SSE error', () => stream('{"title":"PRIVATE"}', 'data: {"error":"PRIVATE"}\n\n')],
  ['malformed event', () => stream('{"title":"PRIVATE"}', 'data: PRIVATE\n\ndata: [DONE]\n\n')],
  ['invalid JSON', () => stream('{"title":"PRIVATE"')],
  ['model refusal', () => stream('{"refused":true}')],
  ['filtered stream', () => stream('{"title":"PRIVATE"}', 'data: {"choices":[{"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n')],
]) {
  test(`${name} returns a safe error and no partial content`, async t => {
    const { text, checks } = await invoke(t, { purpose: 'story' }, {}, { completion })
    assert.ok(text.startsWith('\u001e'))
    assert.match(text, /incomplete|safety check/)
    assert.doesNotMatch(text, /PRIVATE|refused/)
    assert.equal(checks.length, 1)
  })
}
