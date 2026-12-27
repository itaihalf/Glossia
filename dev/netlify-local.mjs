// Keep Glossia's Netlify Dev instance separate from Vite on port 5173.
import { existsSync } from 'node:fs'
import console from 'node:console'
import { Server } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { URL, pathToFileURL } from 'node:url'
import process from 'node:process'

process.chdir(resolve(import.meta.dirname, '..'))
const tools = join(process.env.LOCALAPPDATA, 'Glossia', 'dev-tools')
const cli = join(tools, 'node_modules', 'netlify-cli', 'bin', 'run.js')
if (!existsSync(cli)) throw new Error('Install Netlify CLI in ' + tools + ' first.')

// Check access without creating a lesson or changing any student's data.
async function checkServices() {
  const env = process.env
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(env.SUPABASE_URL) ||
      env.SUPABASE_URL !== env.VITE_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.OPENAI_API_KEY) {
    throw new Error('Start from Open-Glossia-Dev.cmd to enter the local keys.')
  }
  const read = (url, headers) => globalThis.fetch(url, {
    headers, signal: globalThis.AbortSignal.timeout(12000), redirect: 'error',
  })
  const [facts, models] = await Promise.all([
    read(env.SUPABASE_URL + '/rest/v1/bites?select=id&kind=eq.fact&active=eq.true&limit=1',
      { apikey: env.SUPABASE_SERVICE_ROLE_KEY }),
    read('https://api.openai.com/v1/models', { Authorization: 'Bearer ' + env.OPENAI_API_KEY }),
  ])
  if (!facts.ok || !(await facts.json()).length) {
    throw new Error('Cannot read active Bites. Check the Supabase secret and project. HTTP ' + facts.status)
  }
  if (models.status === 401) throw new Error('OpenAI rejected the API key. Check the key and try again.')
  if (models.ok) {
    const ids = new Set((await models.json()).data.map(model => model.id))
    const model = ['gpt-6-luna', 'gpt-4.1-mini', 'gpt-5-mini'].find(id => ids.has(id))
    if (model) {
      env.OPENAI_TRANSLATION_MODEL ||= model
      env.OPENAI_STORY_MODEL ||= model
      console.log('Local translation model:', env.OPENAI_TRANSLATION_MODEL)
    }
  } else {
    console.warn('Could not list OpenAI models. Testing with the configured defaults.')
  }
  console.log('Bites catalog reachable. Sign in as a student at http://127.0.0.1:8889/ when ready.')
}
await checkServices()

// Netlify CLI 27 has no --host flag. Restrict its HTTP proxy and functions
// listeners to the local machine. Leave named pipes and explicit hosts alone.
const listen = Server.prototype.listen
Server.prototype.listen = function (port, ...args) {
  if (typeof port === 'number' && typeof args[0] !== 'string') {
    return listen.call(this, port, '127.0.0.1', ...args)
  }
  if (port && typeof port === 'object' && 'port' in port && !port.host) {
    return listen.call(this, { ...port, host: '127.0.0.1' }, ...args)
  }
  return listen.call(this, port, ...args)
}

// --offline prevents importing site settings or secrets from Netlify. It
// still lets the app's own functions make calls to OpenAI and Supabase.
for (const name of ['VAPID_PRIVATE_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_SUBJECT', 'NETLIFY_AUTH_TOKEN', 'NETLIFY_SITE_ID']) {
  delete process.env[name]
}
process.env.NETLIFY_CLI_TELEMETRY_DISABLED = '1'
process.env.NO_UPDATE_NOTIFIER = '1'
process.env.PATH = [dirname(process.execPath), join(tools, 'npm', 'bin'), process.env.PATH].join(';')
process.env.NETLIFY_EDGE_BOOTSTRAP = new URL('./netlify-edge-local.mjs', import.meta.url).href

// CLI 27.33 only forwards file and site variables to the Edge runtime.
// Supply the three in-memory OpenAI settings without writing a plaintext
// .env file. The Supabase secret belongs only to the Node functions.
const registryPath = resolve(dirname(cli), '../dist/lib/edge-functions/registry.js')
const { EdgeFunctionsRegistryImpl: registry } = await import(pathToFileURL(registryPath).href)
const getVariables = registry.getEnvironmentVariables
registry.getEnvironmentVariables = function (...args) {
  const env = getVariables.apply(this, args)
  delete env.SUPABASE_SERVICE_ROLE_KEY
  for (const name of ['OPENAI_API_KEY', 'OPENAI_STORY_MODEL', 'OPENAI_TRANSLATION_MODEL']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  return env
}

process.argv.splice(1, process.argv.length - 1, cli, 'dev', '--offline', '--no-open', '--skip-gitignore',
  '--port', '8889', '--functions-port', '9997', '--target-port', '5174', '--framework', '#custom',
  '--command', 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort')
await import(pathToFileURL(cli).href)
