import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, envFile: false,
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const [{ sentenceAt }, { useWordLookup, wordBankInput }] = await Promise.all([
  vite.ssrLoadModule('/src/lib/words.ts'),
  vite.ssrLoadModule('/src/hooks/useWordLookup.ts'),
]).finally(() => vite.close())

test('the same verb in two Greek sentences gets distinct lookup context', () => {
  const first = 'Οι μαθητές σχεδίασαν ένα σπίτι.'
  const second = 'Οι φίλοι σχεδίασαν ένα ταξίδι.'
  const paragraph = first + '  ' + second
  assert.equal(sentenceAt(paragraph, paragraph.indexOf('σχεδίασαν'), 'el'), first)
  assert.equal(sentenceAt(paragraph, paragraph.lastIndexOf('σχεδίασαν'), 'el'), second)
})

test('cached results pair each English meaning with the right form and never leak into another sentence', () => {
  const client = new QueryClient()
  const first = { word: 'σχεδίασαν', sentence: 'Οι μαθητές σχεδίασαν ένα σπίτι.' }
  const english = 'The students drew a house.'
  function lookup(selection) {
    let state
    function Reader() {
      state = useWordLookup('student', 'el', selection)
      return null
    }
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Reader)))
    return state
  }

  // Server rendering subscribes to the cache without making an AI request.
  assert.equal(lookup(first).phase, 'loading')
  const [query] = client.getQueryCache().getAll()
  client.setQueryData(query.queryKey, {
    base_form: 'σχεδιάζω', translation: 'to draw', part_of_speech: 'verb', encountered_translation: 'they drew',
    example_source: first.sentence, example_translation: english, example_sentence: first.sentence + ' (' + english + ')',
  })
  const result = lookup(first)
  assert.equal(result.baseForm, 'σχεδιάζω')
  assert.equal(result.translation, 'to draw')
  assert.equal(result.word, 'σχεδίασαν')
  assert.equal(result.encounteredTranslation, 'they drew')
  assert.equal(result.exampleSource, first.sentence)
  assert.equal(result.exampleTranslation, english)
  assert.deepEqual(wordBankInput('student', 'el', result), {
    user_id: 'student', language: 'el', word: 'σχεδιάζω', base_form: 'σχεδιάζω',
    translation: 'to draw', example_sentence: first.sentence + ' (' + english + ')',
    encountered_forms: ['σχεδίασαν'],
  })
  assert.equal(lookup(null).phase, 'closed')
  assert.equal(lookup({ ...first, sentence: 'Οι φίλοι σχεδίασαν ένα ταξίδι.' }).phase, 'loading')
  client.clear()
})

test('the Word Bank stores a singular noun and does not duplicate a capitalized form', () => {
  const noun = {
    phase: 'result', baseForm: 'καρδιά', translation: 'heart', word: 'καρδιές',
    encounteredTranslation: 'hearts', example: 'Τρεις καρδιές. (Three hearts.)',
  }
  const plural = wordBankInput('student', 'el', noun)
  assert.equal(plural.translation, 'heart')
  assert.equal(plural.word, 'καρδιά')
  assert.deepEqual(plural.encountered_forms, ['καρδιές'])
  assert.deepEqual(wordBankInput('student', 'el', { ...noun, word: 'Καρδιά' }).encountered_forms, [])
})

test('a tapped word after a Greek question starts a new context', () => {
  const paragraph = 'Το βλέπεις; Το βλέπω!'
  assert.equal(sentenceAt(paragraph, paragraph.lastIndexOf('Το'), 'el'), 'Το βλέπω!')
})

test('a Bite with adjacent Japanese sentences uses the tapped word offset', () => {
  const text = '今日は雨です。明日は晴れです。'
  assert.equal(sentenceAt(text, text.lastIndexOf('です'), 'ja'), '明日は晴れです。')
})

test('older browsers retain the selected sentence even without final punctuation', t => {
  const segmenter = Intl.Segmenter
  t.after(() => { Intl.Segmenter = segmenter })
  Intl.Segmenter = undefined
  const text = 'Τι σχεδίασαν; Οι μαθητές σχεδίασαν ένα σπίτι'
  assert.equal(sentenceAt(text, text.indexOf('σχεδίασαν'), 'el'), 'Τι σχεδίασαν;')
  assert.equal(sentenceAt(text, text.lastIndexOf('σχεδίασαν'), 'el'), 'Οι μαθητές σχεδίασαν ένα σπίτι')
})
