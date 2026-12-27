import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import webpush from 'web-push'
import { pushOptions, pushSubscription, result } from './bites.js'

// The developer's browser can test Web Push without registering the address
// in the shared database or running the scheduled job for other accounts.
export async function localTestKeys(req) {
  if (process.env.NETLIFY_DEV !== 'true') return null
  const origin = req.headers.get('origin')
  if (!['http://127.0.0.1:8889', 'http://localhost:8889'].includes(origin) ||
      !['127.0.0.1', 'localhost'].includes(new URL(req.url).hostname)) return null
  try {
    const { parseEnv } = await import('node:util')
    const env = parseEnv(await readFile(join(process.cwd(), '.env.bites.local'), 'utf8'))
    return pushOptions(env)
  } catch {
    return null
  }
}

export async function sendLocalTest(db, userId, body, keys, send = webpush.sendNotification.bind(webpush)) {
  const subscription = pushSubscription(body.subscription)
  if (!keys || !subscription || !Number.isSafeInteger(body.id)) return false
  const assignment = await result(db.from('bite_state').select('assigned_id,assigned_on')
    .match({ user_id: userId, assigned_id: body.id, dismissed: false }).maybeSingle())
  if (!assignment || assignment.assigned_on !== body.date) return false

  await send(subscription, JSON.stringify({
    title: 'Glossia · Test notification',
    body: 'Your daily Bite is ready. Tap to explore it.',
    language: 'en', id: assignment.assigned_id, date: assignment.assigned_on,
  }), { vapidDetails: keys, TTL: 60, timeout: 5000, topic: 'glossia-bite-test' })
  return true
}
