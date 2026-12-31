import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInThisContext } from 'node:vm'
import { build } from 'esbuild'
import { act, useContext, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
const require = createRequire(import.meta.url)
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')

// Mount the real auth provider, layouts, form, native dialog portal and RPC client.
// No browser secrets, external network access or persistent fixtures are needed.
const src = fileURLToPath(new URL('../src', import.meta.url))
const { outputFiles } = await build({
  stdin: { resolveDir: src, contents: `
    export { AuthProvider, useAuth } from '@/contexts/AuthContext'
    export { StudentLayout } from '@/components/layout/StudentLayout'
    export { TeacherLayout } from '@/components/layout/TeacherLayout'
    export { FeedbackButton } from '@/components/feedback/TesterFeedback'
    export { ActivityContext, useFeedbackAction, createActivity } from '@/components/feedback/activity'
    export { feedbackInput, newDraft, editDraft } from '@/components/feedback/draft'
    export { feedbackPayload } from '@/lib/testerFeedback'
    export { supabase } from '@/lib/supabase'
  ` },
  alias: { '@': src },
  define: {
    'import.meta.env.VITE_TESTER_FEEDBACK_ENABLED': '"true"',
    'import.meta.env.VITE_TESTER_SCREENSHOTS_ENABLED': '"true"',
  },
  plugins: [{
    name: 'isolated-feedback',
    setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/(supabase|bitePush)$/ }, ({ path }) => ({ path, namespace: 'fake' }))
      builder.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({
        contents: 'export const supabase = {}; export const signOutPushDevice = async () => {}',
      }))
    },
  }],
  jsx: 'automatic', bundle: true, platform: 'node', packages: 'external', format: 'cjs', write: false,
})
const bundle = { exports: {} }
runInThisContext('(function (module,require) {' + outputFiles[0].text + '})')(bundle, require)
const { AuthProvider, useAuth, StudentLayout, TeacherLayout, FeedbackButton, supabase } = bundle.exports

const { ActivityContext, useFeedbackAction, createActivity, feedbackInput, newDraft, editDraft, feedbackPayload } = bundle.exports

// Minimal ReactDOM host. React handles real updates, event handlers and effect cleanup.
class Element extends EventTarget {
  nodeType = 1
  childNodes = []
  style = {}
  attributes = {}
  constructor(name, doc, ns = 'http://www.w3.org/1999/xhtml') {
    super()
    this.tagName = this.nodeName = name.toUpperCase()
    this.ownerDocument = doc
    this.namespaceURI = ns
  }
  setAttribute(name, value) { this.attributes[name] = value }
  removeAttribute(name) { delete this.attributes[name] }
  getAttribute(name) { return this.attributes[name] ?? null }
  appendChild(node) { this.insertBefore(node, null) }
  insertBefore(node, next) {
    node.parentNode?.removeChild(node)
    node.parentNode = this
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, node)
  }
  removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentNode = null }
  get firstChild() { return this.childNodes[0] ?? null }
  get lastChild() { return this.childNodes.at(-1) ?? null }
  get options() { return this.childNodes }
  set textContent(value) { this.childNodes = value ? [this.ownerDocument.createTextNode(value)] : [] }
  get textContent() { return this.childNodes.map(node => node.nodeValue ?? node.textContent).join('') }
  focus() { this.ownerDocument.activeElement = this }
  showModal() { this.open = true }
  close() { this.open = false }
  all(tag) {
    return [ ...(this.tagName === tag ? [this] : []), ...this.childNodes.flatMap(node => node.all?.(tag) ?? []) ]
  }
}

async function mount(t, role, page) {
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9,
    createElement: name => new Element(name, doc),
    createElementNS: (ns, name) => new Element(name, doc, ns),
    createTextNode: nodeValue => ({ nodeType: 3, nodeValue }),
  })
  const body = doc.body = doc.createElement('body')
  doc.documentElement = doc.createElement('html')
  const container = doc.createElement('div')
  body.appendChild(container)
  globalThis.window = { document: doc, HTMLIFrameElement: class {} }
  globalThis.document = doc
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(container)
  t.after(async () => {
    await act(async () => root.unmount())
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.document
    delete globalThis.window
  })
  const state = { body, grants: new Set(), calls: [], reads: 0 }
  supabase.auth = {
    getSession: async () => ({ data: { session: state.session } }),
    onAuthStateChange(listener) {
      state.signIn = id => act(async () => {
        state.session = { user: { id }, access_token: 'fake' }
        listener('SIGNED_IN', state.session)
      })
      return { data: { subscription: { unsubscribe() {} } } }
    },
  }
  supabase.from = table => ({
    select(columns) { this.columns = columns; return this },
    eq(key, id) { this.id = id; return this },
    abortSignal() { return this },
    async maybeSingle() {
      state.reads++
      const id = table === 'user_profiles' ? role + '-' + this.id : this.id
      const membership = state.grants.has(id) ? { profile_id: id } : null
      if (state.failed && (table === 'testers' || this.columns.includes('testers'))) {
        return { data: null, error: { code: 'PGRST200' } }
      }
      if (table === 'testers') return state.delayed?.get(id) ?? { data: membership }
      const profile = { id, auth_user_id: this.id, account_type: role }
      if (this.columns.includes('testers')) profile.testers = membership
      return { data: profile }
    },
  })
  supabase.rpc = (name, args) => ({ abortSignal: async () => {
    state.calls.push({ name, args })
    return { error: state.grants.has(state.auth.profile.id) ? null : { code: '42501' } }
  } })
  function Page() {
    const auth = state.auth = useAuth()
    state.record = useFeedbackAction()
    state.activity = useContext(ActivityContext)
    return h('section', null, auth.profile?.id, page !== 'dashboard' && h(FeedbackButton, { storyError: page === 'stories' }))
  }
  const path = '/' + role + '/' + page
  const router = h(MemoryRouter, { initialEntries: [path], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
    h(Routes, null, h(Route, { element: h(role === 'student' ? StudentLayout : TeacherLayout) },
      h(Route, { path, element: h(Page) }))))
  await act(async () => root.render(h(QueryClientProvider, { client: new QueryClient() }, h(AuthProvider, null, router))))
  return state
}

test('an unavailable tester lookup does not block normal profile loading or navigation', async t => {
  const app = await mount(t, 'teacher', 'profile')
  app.failed = true
  await app.signIn('reader')
  assert.equal(app.auth.profile.id, 'teacher-reader')
  assert.equal(app.auth.profileLoading, false)
  assert.equal(app.body.all('A').length, 5)
  assert.equal(app.body.all('BUTTON').length, 0)
  assert.equal(app.calls.length, 0)
})

test('a delayed membership result cannot expose feedback to a different account', async t => {
  const app = await mount(t, 'student', 'dashboard')
  const pending = Promise.withResolvers()
  app.delayed = new Map([['student-first', pending.promise]])
  await app.signIn('first')
  assert.equal(app.auth.profile.id, 'student-first')
  assert.equal(app.auth.profileLoading, false)
  assert.equal(app.body.all('BUTTON').length, 0)
  await app.signIn('second')
  await act(async () => pending.resolve({ data: { profile_id: 'student-first' } }))
  assert.equal(app.auth.profile.id, 'student-second')
  assert.equal(app.body.all('BUTTON').length, 0)
  assert.equal(app.calls.length, 0)
})

for (const role of ['student', 'teacher']) {
  for (const page of ['dashboard', 'profile', 'stories']) {
    test(role + ' ' + page + ' only offers feedback to the signed-in tester', async t => {
      const app = await mount(t, role, page)
      const { body } = app
      await app.signIn('regular')
      const ordinary = body.textContent
      assert.ok(ordinary.includes(role + '-regular'))
      assert.equal(body.all('NAV').length, 1)
      assert.equal(body.all('A').length, 5)
      assert.equal(body.all('BUTTON').length, 0)
      assert.equal(body.all('DIALOG').length, 0)
      assert.equal(app.calls.length, 0)
      app.grants.add(role + '-tester')
      await app.signIn('tester')
      const label = page === 'dashboard' ? 'Feedback' : 'Send feedback'
      const button = body.all('BUTTON').find(item => item.textContent === label)
      assert.ok(button, 'tester can open feedback from ' + page)
      if (page === 'profile') assert.equal(body.all('BUTTON').length, 1)
      await act(async () => Simulate.click(button))
      assert.equal(body.all('DIALOG')[0]?.open, true)
      assert.equal(body.all('TEXTAREA').length, page === 'stories' ? 3 : 1)
      assert.deepEqual(body.all('INPUT').map(node => node.getAttribute('type')), ['file', 'checkbox', 'checkbox'])
      await act(async () => Simulate.change(body.all('TEXTAREA')[0], { target: { value: '  A private note  ' } }))
      const denied = page === 'stories'
      if (denied) app.grants.clear()
      await act(async () => Simulate.submit(body.all('FORM')[0]))
      assert.equal(app.calls.length, 1)
      const { name, args } = app.calls[0]
      assert.equal(name, 'submit_tester_feedback')
      assert.equal(args.p_category, denied ? 'bug' : 'other')
      assert.equal(args.p_message, 'A private note')
      assert.equal(args.p_contact_ok, false)
      assert.equal(args.p_diagnostics, null)
      assert.notEqual(args.p_has_screenshot, true)
      if (denied) {
        assert.match(body.textContent, /Try again/)
        assert.doesNotMatch(body.textContent, /Feedback sent/)
      } else {
        assert.match(body.textContent, /Feedback sent/)
      }
      await app.signIn('regular')
      assert.equal(body.textContent, ordinary)
      assert.equal(body.all('DIALOG').length, 0)
      assert.equal(body.all('BUTTON').length, 0)
      app.grants.clear()
      await app.signIn('tester')
      assert.ok(body.textContent.includes(role + '-tester'))
      assert.equal(body.all('BUTTON').length, 0)
    })
  }
}

async function startFeedback(app) {
  const { body } = app
  const button = body.all('BUTTON').find(item => item.textContent === 'Feedback')
  await act(async () => Simulate.click(button))
  await act(async () => Simulate.change(body.all('TEXTAREA')[0], { target: { value: 'Private note' } }))
  assert.equal(body.all('OL').length, 0)
}

const checkBox = (app, index, checked) =>
  act(async () => Simulate.change(app.body.all('INPUT')[index], { target: { checked } }))

test('only testers have in-memory activity, limited to the five labels frozen at feedback open', async t => {
  const app = await mount(t, 'student', 'dashboard')
  await app.signIn('regular')
  assert.equal(app.activity, null)
  app.record('save_profile')
  app.grants.add('student-tester')
  await app.signIn('tester')
  assert.deepEqual(app.activity.snapshot().actions.map(item => item.action), ['student_home'])
  const reads = app.reads
  const expected = ['story_ready', 'play_story', 'word_popup', 'translation_ready', 'save_word']
  app.record('generate_story')
  app.record('story_ready')
  app.record('play_story')
  const close = app.activity.show('word_popup')
  app.record('translation_ready')
  app.record('save_word')
  app.record('Private note')
  app.record('/student/stories/private-id')
  const snapshot = app.activity.snapshot()
  assert.deepEqual(snapshot.actions.map(item => item.action), expected)
  for (const item of snapshot.actions) {
    assert.deepEqual(Object.keys(item).sort(), ['action', 'at'])
    assert.equal(new Date(item.at).toISOString(), item.at)
  }
  await startFeedback(app)
  close()
  app.record('word_saved')
  await checkBox(app, 1, true)
  const list = app.body.all('OL')[0]
  assert.equal(list.all('TIME').length, 5)
  assert.match(list.textContent, /Tapped a word/)
  assert.doesNotMatch(list.textContent, /Private note|Word saved|private-id/)
  assert.equal(app.reads, reads)
  assert.equal(app.calls.length, 0)
  await act(async () => Simulate.submit(app.body.all('FORM')[0]))
  assert.equal(app.calls.length, 1)
  const details = app.calls[0].args.p_diagnostics
  assert.equal(details.includeActions, true)
  assert.equal(details.screen, 'student_home')
  assert.equal(details.popup, 'word_popup')
  assert.deepEqual(details.actions, snapshot.actions)
  assert.equal(app.calls[0].args.p_contact_ok, false)
  const old = app.activity
  await app.signIn('regular')
  assert.equal(app.activity, null)
  assert.deepEqual(old.snapshot(), { actions: [] })
  await app.signIn('tester')
  assert.notEqual(app.activity, old)
  assert.deepEqual(app.activity.snapshot().actions.map(item => item.action), ['student_home'])
})

test('unchecking app details removes the preview and all diagnostics even with email consent', async t => {
  const app = await mount(t, 'teacher', 'dashboard')
  app.grants.add('teacher-tester')
  await app.signIn('tester')
  app.record('invite_student')
  await startFeedback(app)
  await checkBox(app, 1, true)
  assert.match(app.body.all('OL')[0].textContent, /Invite a student/)
  await checkBox(app, 2, true)
  await checkBox(app, 1, false)
  assert.equal(app.body.all('OL').length, 0)
  await act(async () => Simulate.submit(app.body.all('FORM')[0]))
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].args.p_contact_ok, true)
  assert.equal(app.calls[0].args.p_diagnostics, null)
  assert.doesNotMatch(JSON.stringify(app.calls), /invite_student|teacher_home|includeActions/)
})

test('screenshot consent is independent, including after edits and retries', () => {
  const activity = createActivity()
  activity.show('add_word')
  const details = { screen: 'student_word_bank', version: '1', platform: 'Web', ...activity.snapshot() }
  const screenshot = new Blob(['test'], { type: 'image/jpeg' })
  const draft = editDraft(newDraft(false), { message: 'Note', screenshot })
  const plain = feedbackPayload(feedbackInput(draft, details))
  assert.equal(plain.p_diagnostics, null)
  assert.equal(plain.p_has_screenshot, true)
  const optedIn = editDraft(draft, { shareDetails: true })
  const sent = feedbackPayload(feedbackInput(optedIn, details))
  assert.equal(sent.p_diagnostics.includeActions, true)
  assert.equal(sent.p_has_screenshot, true)
  const edited = editDraft({ ...optedIn, status: 'failed' }, { shareDetails: false })
  const retry = feedbackPayload(feedbackInput(edited, details))
  assert.notEqual(retry.p_request_id, sent.p_request_id)
  assert.equal(retry.p_diagnostics, null)
  assert.equal(retry.p_has_screenshot, true)
  const unmarked = feedbackPayload({ ...draft, diagnostics: details }).p_diagnostics
  assert.equal('actions' in unmarked || 'popup' in unmarked, false)
})
