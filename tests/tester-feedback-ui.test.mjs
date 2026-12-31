import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server.js'
import { createServer } from 'vite'

// Render with no project credentials, network calls, or browser-only modal portal.
const mocks = {
  '@/contexts/AuthContext': 'export const account = { profile: {id: "test"} }; export const useAuth = () => account',
  '@/components/bites/BiteSheet': 'export const BiteSheet = ({children}) => children',
  '@/lib/supabase': 'export const supabase = {}',
}
const vite = await createServer({
  configFile: false, envFile: false,
  define: { 'import.meta.env.VITE_TESTER_SCREENSHOTS_ENABLED': JSON.stringify('true') },
  esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'feedback-fixtures',
    resolveId: id => Object.hasOwn(mocks, id) ? '\0' + id : null,
    load: id => id.startsWith('\0') ? mocks[id.slice(1)] : null,
  }],
  resolve: { alias: { '@/components/ui': fileURLToPath(new URL('../src/components/ui', import.meta.url)),
    '@/lib/utils': fileURLToPath(new URL('../src/lib/utils.ts', import.meta.url)),
    '@/lib/testerFeedback': fileURLToPath(new URL('../src/lib/testerFeedback.ts', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const [{ TesterFeedback, FeedbackButton }, { FeedbackDialog }, { account }, {
  feedbackScreen, feedbackPlatform, feedbackInput, newDraft, editDraft,
}, { prepareScreenshot },
{ submitFeedback, ScreenshotUploadError }, { supabase }] = await Promise.all([
  vite.ssrLoadModule('/src/components/feedback/TesterFeedback.tsx'),
  vite.ssrLoadModule('/src/components/feedback/FeedbackDialog.tsx'),
  vite.ssrLoadModule('@/contexts/AuthContext'),
  vite.ssrLoadModule('/src/components/feedback/draft.ts'),
  vite.ssrLoadModule('/src/components/feedback/screenshot.ts'),
  vite.ssrLoadModule('/src/lib/testerFeedback.ts'),
  vite.ssrLoadModule('@/lib/supabase'),
]).finally(() => vite.close())

for (const role of ['student', 'teacher']) {
  test(role + ' entry points require tester status, with one button on Profile', () => {
    function render(page, isTester) {
      account.isTester = isTester
      return renderToStaticMarkup(createElement(StaticRouter, { location: '/' + role + '/' + page },
        createElement(TesterFeedback, null, page === 'profile' ? createElement(FeedbackButton) : null)))
    }
    assert.equal(render('profile', false), '')
    assert.equal(render('dashboard', false), '')
    assert.match(render('dashboard', true), />Feedback</)
    const profile = render('profile', true)
    assert.match(profile, /Send feedback/)
    assert.equal(profile.match(/<button/g).length, 1)
  })
}

test('a story error starts a bug draft with optional fields, both consents off', () => {
  const html = renderToStaticMarkup(createElement(FeedbackDialog, {
    open: true, screen: 'student_story_error', storyError: true,
  }))
  assert.match(html, /What happened/)
  assert.match(html, /What did you expect/)
  assert.match(html, /Steps to reproduce/)
  assert.match(html, /Student story error/)
  assert.equal(html.match(/type="checkbox"/g).length, 2)
  assert.doesNotMatch(html, /checked=/)
  assert.doesNotMatch(html, /Error reference/)
  assert.match(html, /Attach screenshot \(optional\)/)
  assert.match(html, /Crop out private details/)
  assert.match(html, /type="file"/)
  assert.doesNotMatch(html, /multiple=|capture=|<img/)
})

test('only a chosen screenshot is uploaded before the matching report and retries reuse its ID', async t => {
  const image = new Blob(['jpeg sample'], { type: 'image/jpeg' })
  const draft = editDraft(newDraft(false), { message: 'A note', screenshot: image })
  const failed = { ...draft, status: 'failed' }
  const calls = []
  const replies = [503, 200, 200]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    const status = replies.shift()
    return Response.json({ ok: status === 200 }, { status })
  })
  supabase.auth = { getSession: async () => ({ data: { session: { user: { id: 'a' }, access_token: 'test' } } }) }
  supabase.rpc = (name, params) => {
    calls.push({ name, params })
    return { abortSignal: async () => ({ error: calls.length === 3 ? 'Lost response' : null }) }
  }
  const submit = (form, owner = 'a') => submitFeedback(feedbackInput(form, {}), owner)
  assert.equal(calls.length, 0)
  await assert.rejects(submit(draft, 'different account'), ScreenshotUploadError)
  await assert.rejects(submit({ ...draft, screenshot: new Blob([new Uint8Array(1_000_001)], { type: 'image/jpeg' }) }), ScreenshotUploadError)
  assert.equal(calls.length, 0)
  await assert.rejects(submit(draft), ScreenshotUploadError)
  assert.equal(calls.length, 1)
  await assert.rejects(submit(failed), /Feedback could not be sent/)
  await submit(failed)
  for (const call of [calls[0], calls[1], calls[3]]) {
    assert.equal(call.url, '/.netlify/functions/tester-screenshot')
    assert.equal(call.options.body, image)
    assert.equal(call.options.headers['X-Glossia-Feedback-ID'], draft.requestId)
    assert.equal(call.options.headers.Authorization, 'Bearer test')
  }
  assert.deepEqual(calls[2], calls[4])
  assert.equal(calls[2].name, 'submit_tester_feedback')
  assert.equal(calls[2].params.p_has_screenshot, true)
  assert.equal(calls[2].params.p_request_id, draft.requestId)
  assert.ok(!Object.values(calls[2].params).includes(image))
  const removed = editDraft(failed, { screenshot: undefined })
  assert.notEqual(removed.requestId, draft.requestId)
  assert.notEqual(editDraft(failed, { screenshot: new Blob() }).requestId, draft.requestId)
  await submit(removed)
  assert.equal(calls.length, 6)
  assert.equal(calls[5].params.p_has_screenshot, false)
  assert.equal(calls[5].params.p_request_id, removed.requestId)
})

test('switching accounts during upload never sends the report from the next account', async t => {
  let accountId = 'a'
  supabase.auth = { getSession: async () => ({ data: { session: { user: { id: accountId }, access_token: 'test' } } }) }
  supabase.rpc = t.mock.fn()
  t.mock.method(globalThis, 'fetch', async () => {
    accountId = 'b'
    return Response.json({ ok: true })
  })
  const input = feedbackInput(editDraft(newDraft(false), { message: 'Original draft' }), {})
  const screenshot = new Blob(['jpeg sample'], { type: 'image/jpeg' })
  await assert.rejects(submitFeedback({ ...input, screenshot }, 'a'), /Sign in/)
  await assert.rejects(submitFeedback(input, 'a'), /Sign in/)
  assert.equal(supabase.rpc.mock.callCount(), 0)
})

test('screenshot preparation limits dimensions and encoded bytes, excludes filename and rejects unsupported files', async t => {
  await assert.rejects(prepareScreenshot(new File(['txt'], 'test.txt', { type: 'text/plain' })))
  await assert.rejects(prepareScreenshot({ size: 16_000_001, type: 'image/png' }))
  const sizes = []
  const image = { width: 1440, height: 2880, close: t.mock.fn() }
  const canvas = {
    getContext: () => ({ fillRect() {}, drawImage(source, x, y, w, h) {
      assert.equal(source, image)
      sizes.push([w, h])
    } }),
    toBlob(callback, type) {
      callback(new Blob([new Uint8Array(sizes.length === 1 ? 1_000_001 : 800_000)], { type }))
    },
  }
  const before = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  })
  globalThis.document = { createElement: () => canvas }
  globalThis.createImageBitmap = async () => image
  const blob = await prepareScreenshot(new File(['raw'], 'private-name.png', { type: 'image/png' }))
  assert.equal(blob.type, 'image/jpeg')
  assert.equal(blob.name, undefined)
  assert.equal(blob.size, 800_000)
  assert.deepEqual(sizes, [[960, 1920], [800, 1600]])
  assert.equal(image.close.mock.callCount(), 1)
})

test('diagnostics only use known labels and coarse platforms', () => {
  assert.equal(feedbackScreen('/student/stories/private-id', false), 'student_story_reader')
  assert.equal(feedbackScreen('/teacher/classes/private-class', true), 'teacher_story_error')
  assert.equal(feedbackScreen('/student/unknown-page/private-text', false), 'app')
  assert.equal(feedbackPlatform('Mozilla Android 14 DeviceName'), 'Android')
  assert.equal(feedbackPlatform('iPhone OS 17'), 'iOS')
  assert.equal(feedbackPlatform('Unknown private details'), 'Web')
})

test('retry keeps the request ID and draft, edits after failure use a new ID and honor consent', () => {
  const details = { screen: 'student_home', version: '0.1.0', platform: 'Android' }
  const draft = editDraft(newDraft(true), { message: '  Audio froze ', expected: 'Speech', steps: 'Tap play' })
  const failed = { ...draft, status: 'failed' }
  assert.deepEqual(feedbackInput(failed, details), feedbackInput(draft, details))
  assert.deepEqual(feedbackInput(failed, details), {
    category: 'bug', message: 'Audio froze', expected: 'Speech', steps: 'Tap play',
    requestId: draft.requestId, contactOk: false,
  })
  const edited = editDraft(failed, { category: 'idea', shareDetails: true })
  assert.notEqual(draft.requestId, edited.requestId)
  assert.deepEqual(feedbackInput(edited, details), {
    category: 'idea', message: 'Audio froze', requestId: edited.requestId, contactOk: false, diagnostics: details,
  })
  const consent = editDraft(edited, { contactOk: true, shareDetails: false })
  assert.equal(feedbackInput(consent, details).contactOk, true)
  assert.equal(feedbackInput(consent, details).diagnostics, undefined)
})
