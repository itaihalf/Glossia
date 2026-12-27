import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/lib/reportSources.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const { reportSourceLabels, buildReport } =
  await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

test('a saved story report sends the reference and omits unrelated client fields', () => {
  const target = {
    kind: 'story', source: 'story_reader', targetId: '123', compact: true,
    reporter_id: 'client-supplied', target_owner_id: 'client-supplied', status: 'resolved',
  }
  assert.deepEqual(buildReport(target, 'other', '   ', undefined), {
    kind: 'story', source: 'story_reader', target_id: '123', reason: 'other',
    details: null, excerpt: null,
  })
})

for (const source of ['bite_explore', 'word_popup', 'bite_word_popup']) {
  test(`a translation report from ${source} keeps only the selected passage`, () => {
    const excerpt = 'καρδιές — hearts'
    const target = { kind: 'translation', source, excerpt: 'Earlier passage. ' + excerpt, label: 'Report' }
    assert.deepEqual(buildReport(target, 'inaccurate', '  Check the plural.  ', excerpt), {
      kind: 'translation', source, target_id: null, reason: 'inaccurate',
      details: 'Check the plural.', excerpt,
    })
  })
}

test('report locations have display labels that distinguish the two word popups', () => {
  assert.equal(Object.keys(reportSourceLabels).length, 16)
  for (const label of Object.values(reportSourceLabels)) {
    assert.equal(typeof label, 'string')
    assert.ok(label.trim())
  }
  assert.notEqual(reportSourceLabels.word_popup, reportSourceLabels.bite_word_popup)
})

for (const filename of ['content_report_source.sql']) {
  test(`${filename} permits the app's report locations and defaults legacy reports to unknown`, () => {
    const sql = readFileSync(new URL('../supabase/migrations/' + filename, import.meta.url), 'utf8')
    assert.match(sql, /source\s+text\s+not\s+null\s+default\s+'unknown'/i)
    const allowed = sql.match(/check\s*\(\s*source\s+in\s*\(([^)]+)\)/i)
    assert.ok(allowed, 'Missing source check constraint')
    const values = Array.from(allowed[1].matchAll(/'([^']+)'/g), match => match[1])
    assert.deepEqual(values.sort(), ['unknown', ...Object.keys(reportSourceLabels)].sort())
    assert.match(sql, /grant\s+insert\s*\([^)]*\bsource\b[^)]*\)\s+on\s+public\.content_reports\s+to\s+authenticated/i)
  })
}
