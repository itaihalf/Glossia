import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { createClient } from '@supabase/supabase-js'

// Exercise the same TypeScript module and Supabase request builder used by the reader.
const source = readFileSync(new URL('../src/lib/storyFeedback.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const { difficultyOptions, saveStoryFeedback, hasStoryFeedback } =
  await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

const storyId = 'ea110000-0000-0000-0000-000000000001'
function harness(...responses) {
  const calls = []
  const db = createClient('https://test.example.invalid', 'sample', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, options) => {
      const req = new Request(input, options)
      const url = new URL(req.url)
      calls.push({
        method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams),
        body: req.body ? await req.json() : null,
      })
      return responses.shift()
    } },
  })
  return { db, calls }
}

test('the dashboard difficulty scale retains its original order and scores', () => {
  assert.deepEqual(difficultyOptions.map(x => [x.score, x.label]), [
    [1, 'Smooth cruise'], [2, 'No big deal'], [3, 'Sweet spot'], [4, 'Fair challenge'], [5, 'Tough enchilada'],
  ])
})

for (const comment of ['  More short sentences, please.  ', '  ', '']) {
  test('the rating sends only the story ID, score and normalized comment ' + JSON.stringify(comment), async () => {
    const { db, calls } = harness(new Response(null, { status: 201 }))
    assert.equal(await saveStoryFeedback(db, storyId, 3, comment), 'saved')
    assert.deepEqual(calls, [{
      path: '/rest/v1/story_feedback', method: 'POST', query: {},
      body: { story_id: storyId, difficulty: 3, comment: comment.trim() || null },
    }])
  })
}

test('a failed rating retries independently of completion and never overwrites an existing response', async () => {
  const { db, calls } = harness(
    Response.json({ code: '42501', message: 'Denied' }, { status: 403 }),
    Response.json({ code: '23505', message: 'Duplicate' }, { status: 409 }),
  )
  await assert.rejects(saveStoryFeedback(db, storyId, 5, 'The verbs'), { code: '42501' })
  assert.equal(await saveStoryFeedback(db, storyId, 5, 'The verbs'), 'already-rated')
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  assert.equal(calls[0].path, '/rest/v1/story_feedback')
})

test('a returning class reader checks only their own story marker', async () => {
  const { db, calls } = harness(Response.json([]), Response.json([{ story_id: storyId }]))
  const { signal } = new AbortController()
  assert.equal(await hasStoryFeedback(db, storyId, signal), false)
  assert.equal(await hasStoryFeedback(db, storyId, signal), true)
  assert.deepEqual(calls[0], {
    method: 'GET', path: '/rest/v1/story_feedback', query: { select: 'story_id', story_id: 'eq.' + storyId }, body: null,
  })
})
