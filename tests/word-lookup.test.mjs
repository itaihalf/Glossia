import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { octopus, sampleWord } from '../dev/bite-samples.mjs'

// Use the real TypeScript module and its imports, without listening on a port.
const vite = await createServer({
  configFile: false, envFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { normalizeWord } = await vite.ssrLoadModule('/src/lib/ai.ts').finally(() => vite.close())

function respond(t, result) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/generate')
    const request = JSON.parse(options.body)
    assert.equal(request.purpose, 'translation')
    assert.equal(request.responseFormat, 'json_object')
    requests.push(request)
    return Response.json(result)
  })
  return requests
}

const sentence = 'Οι μαθητές σχεδίασαν ένα σπίτι.'
const verb = {
  base_form: 'σχεδιάζω', translation: 'to draw', part_of_speech: 'verb',
  encountered_translation: 'they drew', example_translation: 'The students drew a house.',
}

test('one lookup pairs the verb with its dictionary meaning and the tapped form with its own meaning', async t => {
  const requests = respond(t, { ...verb, encountered_form: 'σχεδιάζω', example_source: 'Wrong example.' })
  const result = await normalizeWord('σχεδίασαν', 'el', sentence)
  assert.equal(requests.length, 1)
  assert.ok(requests[0].prompt.startsWith('Word: "σχεδίασαν" (Greek)\nContext: "' + sentence + '"\n'))
  assert.match(requests[0].prompt, /"encountered_translation"/)
  assert.deepEqual(result, {
    ...verb, encountered_form: 'σχεδίασαν', example_source: sentence,
    example_sentence: 'Οι μαθητές σχεδίασαν ένα σπίτι. (The students drew a house.)',
  })
})

test('the Bite demo distinguishes a plural meaning and keeps the singular for Word Bank review', async t => {
  const { content } = octopus.short[0]
  respond(t, sampleWord('καρδιές', 'short', content))
  const result = await normalizeWord('καρδιές', 'el', content)
  assert.equal(result.base_form, 'καρδιά')
  assert.equal(result.translation, 'heart')
  assert.equal(result.encountered_translation, 'hearts')
  assert.equal(result.example_translation, 'An octopus has three hearts.')
})

test('the same word in different sentences keeps its own English example in the Bite demo', () => {
  for (const pair of octopus.long) {
    for (const word of pair.content.match(/\p{L}+/gu)) {
      const result = sampleWord(word, 'long', pair.content)
      assert.equal(result.example_translation, pair.translation)
      assert.ok(result.encountered_translation)
    }
  }
})

test('a manual Word Bank entry uses a newly supplied example with the original input', async t => {
  const requests = respond(t, { ...verb, example_source: sentence })
  const result = await normalizeWord('σχεδίασαν', 'el')
  assert.match(requests[0].prompt, /"example_source"/)
  assert.equal(result.example_source, sentence)
  assert.equal(result.encountered_form, 'σχεδίασαν')
  assert.equal(result.translation, 'to draw')
  assert.equal(result.example_sentence, sentence + ' (The students drew a house.)')
})

test('an unchanged noun can use one gloss without repeating the meaning in the response', async t => {
  respond(t, { base_form: 'σπίτι', translation: 'house', part_of_speech: 'noun', example_translation: verb.example_translation })
  const result = await normalizeWord('σπίτι', 'el', sentence)
  assert.equal(result.encountered_translation, 'house')
})

for (const [word, base_form, translation, encountered_translation, greek, english] of [
  ['Μπορούν', 'μπορώ', 'can', 'they can', 'Μπορούν να παίξουν.', 'They can play.'],
  ['Πρέπει', 'πρέπει', 'must', 'we must', 'Πρέπει να φύγουμε.', 'We must leave.'],
  ['παίρνει', 'παίρνω', 'to pick up', 'it picks up', octopus.long[2].content, octopus.long[2].translation],
]) {
  test(`accepts the English verb gloss "${translation}"`, async t => {
    respond(t, { base_form, translation, encountered_translation, part_of_speech: 'verb', example_translation: english })
    const result = await normalizeWord(word, 'el', greek)
    assert.equal(result.translation, translation)
    assert.equal(result.encountered_translation, encountered_translation)
  })
}

for (const [problem, change] of [
  ['ambiguous single gloss for a conjugated form', { encountered_translation: undefined }],
  ['conjugation in the dictionary slot', { translation: 'they drew' }],
  ['malformed headword', { base_form: [] }],
  ['blank dictionary translation', { translation: ' ' }],
  ['missing sentence translation', { example_translation: null }],
]) {
  test('lookup rejects ' + problem + ' before saving', async t => {
    const requests = respond(t, { ...verb, ...change })
    await assert.rejects(normalizeWord('σχεδίασαν', 'el', sentence), /unexpected format/)
    assert.equal(requests.length, 1)
  })
}
