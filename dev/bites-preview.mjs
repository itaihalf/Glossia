// Only the report dialog can connect to Supabase. All other data is local.
import { createServer, loadEnv } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import process from 'node:process'
import { formatBite } from '../netlify/lib/bite-text.js'
import { octopus, sampleWord } from './bite-samples.mjs'

const port = 53176
const { VITE_DEMO_REPORT_URL: reportUrl, VITE_DEMO_REPORT_KEY: reportKey } =
  loadEnv('bites-demo', process.cwd(), 'VITE_DEMO_REPORT_')
if ((reportUrl || reportKey) && (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(reportUrl) ||
    !/^sb_publishable_[\w-]+$/.test(reportKey))) {
  throw new Error('The Bites demo requires a project URL and a Supabase publishable key.')
}
const preferences = { content: 'both', length: 'short', notificationTime: '14:00' }
let dismissed = false
const words = []

async function body(req) {
  let raw = ''
  for await (const chunk of req) raw += chunk
  return raw ? JSON.parse(raw) : {}
}

const fixture = {
  name: 'bites-preview',
  enforce: 'pre',
  transformIndexHtml(html) {
    return html.replace('<title>Glossia</title>', '<title>Glossia · Sample Bites</title>')
  },
  transform(code, id) {
    if (id.endsWith('/src/contexts/AuthContext.tsx')) return `
      const profile = {
        id: 'profile', nickname: 'Maya', avatar_emoji: '🐙', current_learning_language: 'el',
        language_levels: { el: 'beginner' }, interests: ['animals'], streak_count: 0,
        goal_stories: 2, goal_period: 'day', stories_read_today: 1, stories_completed_total: 5,
      }
      export const useAuth = () => ({ profile, refreshProfile: () => {} })
    `
    if (id.endsWith('/src/main.tsx')) return `
      import { createRoot } from 'react-dom/client'
      import { BrowserRouter } from 'react-router-dom'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import './index.css'
      import StudentDashboard from './pages/student/StudentDashboard'
      import { DemoReports } from '/dev/DemoReports.tsx'
      import { supabase } from './lib/supabase'
      supabase.auth.getSession = async () => ({ data: { session: { access_token: 'sample' } } })
      createRoot(document.getElementById('root')).render(
        <QueryClientProvider client={new QueryClient()}>
          <BrowserRouter><DemoReports>
            <main style={{ maxWidth: 390, margin: '0 auto' }}><StudentDashboard /></main>
          </DemoReports></BrowserRouter>
        </QueryClientProvider>
      )
    `
  },
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const respond = payload => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(payload))
      }
      try {
        if (req.url === '/.netlify/functions/bites') {
          const b = await body(req)
          if (b.action === 'preferences') {
            if (!Object.hasOwn(octopus, b.length)) throw new Error('Invalid length')
            preferences.content = b.content
            preferences.length = b.length
            preferences.notificationTime = b.notificationTime ?? preferences.notificationTime
          }
          if (b.action === 'dismiss') dismissed = b.dismissed
          const { content, translation } = formatBite(octopus[preferences.length], 'el', preferences.length)
          const bite = {
            id: 1, kind: 'fact', topic: 'animals', language: 'el', text: content, english: translation,
            sourceName: 'Natural History Museum',
            sourceUrl: 'https://www.nhm.ac.uk/discover/octopuses-keep-surprising-us-here-are-eight-examples-how.html',
          }
          return respond({
            available: true, preferences, date: new Date().toISOString().slice(0, 10), assignedId: 1,
            bite: !dismissed && ['both', 'facts'].includes(preferences.content) ? bite : null,
            dismissed, pushEnabled: false, publicKey: null,
          })
        }
        if (req.url.startsWith('/rest/v1/word_bank')) {
          if (req.method === 'POST') {
            const entry = { id: String(words.length + 1), status: 'learning', ...await body(req) }
            words.push(entry)
            return respond(entry)
          }
          const items = words.filter(({ status }) => req.url.includes('status=eq.' + status))
          res.setHeader('content-range', '0-0/' + items.length)
          return respond(items)
        }
        if (req.url === '/api/generate') {
          const { prompt } = await body(req)
          const word = prompt.match(/^Word: "([^"]+)"/)?.[1]
          const context = prompt.match(/^Context: (.+)$/m)?.[1]
          return respond(sampleWord(word, preferences.length, context && JSON.parse(context)))
        }
        // A misrouted report must never look like a successful submission.
        if (req.url.startsWith('/rest/v1/content_reports')) {
          res.statusCode = 503
          return respond({ message: 'Connect reporting and sign in to send a report.' })
        }
        if (req.url.startsWith('/rest/')) return respond([])
        next()
      } catch {
        res.statusCode = 400
        respond({ error: 'Invalid sample request.' })
      }
    })
  },
}

const server = await createServer({
  envFile: false,
  resolve: {
    // Vite prepends array entries so this exact alias runs before the app's @/ rule.
    alias: [{
      find: '@/components/safety/ReportButton',
      replacement: fileURLToPath(new URL('./DemoReports.tsx', import.meta.url)),
    }],
  },
  define: {
    'import.meta.env.VITE_DEMO_REPORT_URL': JSON.stringify(reportUrl || ''),
    'import.meta.env.VITE_DEMO_REPORT_KEY': JSON.stringify(reportKey || ''),
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:' + port),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('sample'),
  },
  cacheDir: 'node_modules/.vite-bites-preview',
  plugins: [fixture],
  server: { host: '127.0.0.1', port, strictPort: true, cors: false },
})
await server.listen()
server.printUrls()
