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

async function invoke(t, selector, overrides = {}) {
  const env = { OPENAI_API_KEY: 'offline-test', ...overrides }
  const previous = globalThis.Deno
  globalThis.Deno = { env: { get: key => env[key] } }
  t.after(() => {
    if (previous === undefined) delete globalThis.Deno
    else globalThis.Deno = previous
  })

  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return openAIStream()
  })
  const response = await generate(new Request('https://example.test/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Return JSON', responseFormat: 'json_object', ...selector }),
  }))
  return { response, requests }
}

const overrides = { OPENAI_STORY_MODEL: 'story-test', OPENAI_TRANSLATION_MODEL: 'word-test' }
for (const [purpose, legacyModel, configured] of [
  ['story', 'gpt-5-mini', 'story-test'],
  ['translation', 'gpt-5-nano', 'word-test'],
]) {
  for (const selector of [{ purpose }, { model: legacyModel }]) {
    const name = selector.purpose ?? selector.model
    test(`${name} defaults to Luna and streams Unicode JSON`, async t => {
      const { response, requests } = await invoke(t, selector)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { title: 'Η γάτα' })
      assert.equal(requests.length, 1)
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
    const { response, requests } = await invoke(t, selector)
    assert.equal(response.status, 400)
    assert.equal(requests.length, 0)
  })
}
