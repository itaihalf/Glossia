import { BiteError, bitesDatabase, prepareBite, pushOptions, pushSubscription, result } from '../lib/bites.js'
import { localTestKeys, sendLocalTest } from '../lib/bite-test.js'

function reply(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
const invalid = () => reply(400, { error: 'Invalid Bite request.' })
const stale = () => reply(409, { error: 'This Bite is no longer current.' })

async function changeVisibility(db, args, { id, date, dismissed }) {
  // Derive the local day and assignment from the authenticated student's state.
  // A tab left open overnight must never silence the next day's reminder.
  const current = await result(db.rpc('daily_bite', args))
  if (current.date !== date || current.assigned_id !== id) return stale()
  if (!dismissed && !current.dismissed) return current.bite ? current : stale()

  // Consume the day’s push slot together with Done. Also cover cards hidden by
  // older clients before reopening them. Never expose a window for a new claim.
  const updated = await result(db.from('bite_state')
    .update({ dismissed: true, push_date: date, push_receipt: null, retry_at: null })
    .match({ user_id: args.p_user_id, assigned_on: date, assigned_id: id, dismissed: current.dismissed })
    .select('user_id').maybeSingle())
  if (!updated) return stale()
  if (dismissed) return { ...current, dismissed: true, bite: null }

  // The normal selection rules apply to the same reserved ID on View again.
  const restore = { p_user_id: args.p_user_id, p_bite_id: id, p_dismissed: false }
  const restored = await result(db.rpc('daily_bite', restore))
  if (restored.bite) return restored

  // Keep View again available if the user subsequently changes their settings.
  await result(db.rpc('daily_bite', { ...restore, p_dismissed: true }))
  return reply(409, { error: 'Today’s Bite has expired or no longer matches your settings.' })
}

async function closeNotification(db, { receipt, id, date }) {
  // A service worker has no login session. This receipt works once, for
  // dismissal of the exact notification, and never grants read access.
  if (typeof receipt !== 'string' || !/^[a-f0-9-]{36}$/.test(receipt) ||
      !Number.isSafeInteger(id) || typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return invalid()
  await result(db.from('bite_state').update({ dismissed: true, push_receipt: null })
    .match({ push_receipt: receipt, assigned_id: id, assigned_on: date, push_date: date }))
  return reply(200, { ok: true })
}

export default async function bites(req) {
  if (req.method !== 'POST') return reply(405, { error: 'POST required.' })
  if (!req.headers.get('content-type')?.startsWith('application/json')) return invalid()
  const raw = await req.text()
  if (raw.length > 8192) return invalid()
  let body
  try { body = JSON.parse(raw) } catch { return invalid() }
  if (!body || typeof body.action !== 'string') return invalid()
  const db = bitesDatabase()
  if (!db) return reply(503, { available: false })
  const push = pushOptions()
  try {
    if (body.action === 'close') return await closeNotification(db, body)
    const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return reply(401, { error: 'Sign in to see your Bite.' })
    const { data: { user }, error } = await db.auth.getUser(token)
    if (error || !user) return reply(401, { error: 'Please sign in again.' })
    const profile = await result(db.from('user_profiles').select('id')
      .eq('auth_user_id', user.id).eq('account_type', 'student').eq('onboarding_complete', true).maybeSingle())
    if (!profile) return reply(403, { available: false })
    const testKeys = await localTestKeys(req)
    const args = { p_user_id: profile.id }
    if (body.timezone) {
      if (typeof body.timezone !== 'string' || body.timezone.length > 80) return invalid()
      try {
        args.p_timezone = new Intl.DateTimeFormat('en', { timeZone: body.timezone }).resolvedOptions().timeZone
      } catch { return invalid() }
    }
    switch (body.action) {
      case 'today': break
      case 'testPush': {
        if (!testKeys) return invalid()
        try {
          const sent = await sendLocalTest(db, profile.id, body, testKeys)
          return sent ? reply(200, { sent }) : reply(409, { error: 'Reopen today’s Bite before testing.' })
        } catch {
          return reply(502, { error: 'Could not send the test. Check your connection and try again.' })
        }
      }
      case 'preferences':
        if (!['off', 'facts', 'news', 'both'].includes(body.content) ||
            !['short', 'medium', 'long'].includes(body.length)) return invalid()
        args.p_mode = body.content
        args.p_length = body.length
        if (body.notificationTime !== undefined) {
          if (typeof body.notificationTime !== 'string' ||
              !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.notificationTime)) return invalid()
          args.p_notification_time = body.notificationTime
        }
        break
      case 'dismiss':
        if (typeof body.dismissed !== 'boolean' || !Number.isSafeInteger(body.id) ||
            typeof body.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(body.date)) return invalid()
        break
      case 'signOutDevice':
        if (typeof body.endpoint !== 'string' || body.endpoint.length > 2048) return invalid()
        await result(db.from('bite_subscriptions').delete()
          .match({ user_id: profile.id, endpoint: body.endpoint }))
        return reply(200, { ok: true })
      case 'subscribe':
      case 'unsubscribe': {
        const subscription = body.action === 'subscribe' ? pushSubscription(body.subscription) : null
        if (body.action === 'subscribe' && (!push || !subscription)) {
          return reply(400, { error: 'Could not register this browser for notifications.' })
        }
        if (subscription && args.p_timezone) await result(db.rpc('daily_bite', args))
        await result(db.rpc('set_bite_subscription', { p_user_id: profile.id, p_subscription: subscription }))
        return reply(200, { pushEnabled: Boolean(subscription) })
      }
      default: return invalid()
    }
    const state = body.action === 'dismiss'
      ? await changeVisibility(db, args, body)
      : await result(db.rpc('daily_bite', args))
    if (state instanceof Response) return state
    let bite = null, loadError = null
    try {
      bite = await prepareBite(db, profile.id, state, AbortSignal.timeout(22_000))
    } catch (error) {
      // Keep settings accessible even if translation or moderation is down.
      loadError = error instanceof BiteError ? error.message
        : ['AbortError', 'TimeoutError'].includes(error?.name) ? 'The translation took too long. Please try again.'
        : 'Could not load today’s Bite.'
      console.error('Bite preparation failed:', loadError)
    }
    return reply(200, {
      available: true, bite, loadError, assignedId: state.assigned_id, date: state.date,
      dismissed: state.dismissed,
      preferences: { content: state.mode, length: state.length, notificationTime: state.notification_time ?? '14:00' },
      pushEnabled: state.push_enabled, publicKey: push?.publicKey ?? null,
      ...(testKeys && { testPublicKey: testKeys.publicKey }),
    })
  } catch (error) {
    if (error.code === 'P0409') return stale()
    if (error.code === '22023') return invalid()
    if (['PGRST202', 'PGRST205', '42P01'].includes(error.code)) return reply(503, { available: false })
    console.error('Bites service unavailable')
    return reply(503, { error: 'Bites are unavailable. Please try again.' })
  }
}
