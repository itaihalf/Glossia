import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

// Render the shared sheet without loading project credentials or starting a server.
const vite = await createServer({
  envFile: false,
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://sample.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('sample'),
  },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const [{ WordPopupSheet }, { exampleMatch, sameWordForm }] = await Promise.all([
  vite.ssrLoadModule('/src/components/stories/WordPopupSheet.tsx'),
  vite.ssrLoadModule('/src/lib/wordExample.ts'),
]).finally(() => vite.close())

function popup(reportSource, word) {
  return renderToStaticMarkup(createElement(WordPopupSheet, {
    reportSource, lang: 'el', inDialog: reportSource === 'bite_word_popup',
    addState: 'idle', transferState: 'idle', existingStatus: null,
    state: {
      phase: 'result', exampleSource: 'Οι μαθητές σχεδίασαν ένα σπίτι.',
      exampleTranslation: 'The students drew a house.', ...word,
    },
  }))
}

for (const source of ['word_popup', 'bite_word_popup']) {
  test(source + ' pairs dictionary and contextual meanings and offers both pronunciations', () => {
    const html = popup(source, {
      word: 'σχεδίασαν', baseForm: 'σχεδιάζω', pos: 'verb',
      translation: 'to draw', encounteredTranslation: 'they drew',
    })
    assert.match(html, /Pronounce σχεδιάζω.*>to draw<.*In this sentence.*Pronounce σχεδίασαν.*they drew/s)
    assert.match(html, /<strong[^>]*>σχεδίασαν<\/strong>/)
    assert.match(html, /<strong[^>]*>drew<\/strong>/)
    assert.match(html, /Report translation/)
    assert.match(html, /Add to Word Bank/)
  })

  test(source + ' avoids repeating identical forms and keeps the bilingual example', () => {
    const html = popup(source, {
      word: 'σπίτι', baseForm: 'σπίτι', pos: 'noun', translation: 'house', encounteredTranslation: 'house',
    })
    assert.equal(html.match(/aria-label="Pronounce /g).length, 1)
    assert.doesNotMatch(html, /—/)
    assert.match(html, /<strong[^>]*>σπίτι<\/strong>/)
    assert.match(html, /<strong[^>]*>house<\/strong>/)
  })
}

test('word comparisons handle capitalization and canonical accents', () => {
  assert.ok(sameWordForm('Κάθε'.normalize('NFD'), 'κάθε', 'el'))
  assert.ok(sameWordForm('İstanbul', 'istanbul', 'tr'))
  assert.ok(!sameWordForm('καρδιά', 'καρδιές', 'el'))
})

test('example emphasis respects word boundaries and preserves sentence text', () => {
  assert.equal(exampleMatch('The student withdrew.', 'they drew', 'en'), null)
  assert.equal(exampleMatch('An octopus has three hearts.', 'it has', 'en').word, 'has')
  assert.equal(exampleMatch('Οι μαθητές σχεδίασαν ένα σπίτι.', 'μαθητής', 'el'), null)
  assert.deepEqual(exampleMatch('今日も雨です。', '雨', 'ja'), { before: '今日も', word: '雨', after: 'です。' })
  assert.equal(exampleMatch('Hi there!', '.*', 'en'), null)
})
