import webpush from 'web-push'
import { bitesDatabase, prepareBite, pushOptions, pushSubscription, result } from '../lib/bites.js'

// Check each minute so every local time is selectable. Postgres applies the
// learner's time zone and claims each date once, even across a clock change.
export const config = { schedule: '* * * * *' }

const utcDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' })

function deliveryTTL({ bite, date, timezone }, now) {
  const localDay = new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  const assignedDay = utcDay.format(Date.parse(date))
  const isCurrent = time => localDay.format(time) === assignedDay
  let end = now + 4 * 60 * 60 * 1000
  if (bite.expires_at) end = Math.min(end, Date.parse(bite.expires_at))
  if (!(end > now) || !isCurrent(now)) return 0

  // Near midnight, find the actual date boundary. A DST change can skip
  // or repeat part of the evening, so a fixed UTC offset is unreliable.
  if (!isCurrent(end)) {
    let start = now
    while (end - start > 1) {
      const mid = Math.floor((start + end) / 2)
      if (isCurrent(mid)) start = mid
      else end = mid
    }
  }
  return Math.floor((end - now) / 1000)
}

export async function sendBite(db, job, vapidDetails, signal, send = webpush.sendNotification.bind(webpush), now = Date.now) {
  const { user_id, date, receipt } = job
  const subscription = pushSubscription(job.subscription)
  if (!subscription) return 'invalid'
  try {
    const state = await result(db.rpc('daily_bite', { p_user_id: user_id }).abortSignal(signal))
    if (!state.push_enabled || state.date !== date || !state.bite) return 'skipped'
    const bite = await prepareBite(db, user_id, state, signal)
    if (!bite) return 'skipped'
    // Unsubscribing, changing devices or dismissing during translation
    // invalidates the receipt. Recheck it before contacting the push service.
    const current = await result(db.from('bite_state').select('assigned_id')
      .match({ user_id, push_receipt: receipt, assigned_id: bite.id, dismissed: false })
      .abortSignal(signal).maybeSingle())
    if (!current) return 'skipped'
    const chars = Array.from(bite.text)
    const payload = JSON.stringify({
      title: bite.kind === 'news' ? 'Glossia · In the news' : 'Glossia · Did you know?',
      body: chars.length > 180 ? chars.slice(0, 179).join('') + '…' : bite.text,
      language: bite.language, id: bite.id, receipt, date,
    })
    const TTL = deliveryTTL(state, now())
    if (TTL <= 0) return 'skipped'
    await send(subscription, payload, { vapidDetails, TTL, timeout: 4500, topic: 'glossia-bite' })
    return 'sent'
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      await result(db.from('bite_subscriptions').delete().match({ user_id, endpoint: subscription.endpoint }))
      return 'expired'
    }
    // A student may have finished and reopened the Bite during the provider
    // request. Only the still-current claim can schedule another attempt.
    const retry = await result(db.from('bite_state')
      .update({ retry_at: new Date(now() + 120_000).toISOString() })
      .match({ user_id, push_date: date, push_receipt: receipt, dismissed: false })
      .lt('push_attempts', 3).is('retry_at', null).select('user_id').maybeSingle())
    return retry ? 'retry' : 'failed'
  }
}

export default async function dailyPush() {
  const vapid = pushOptions()
  if (!vapid) return
  const db = bitesDatabase()
  if (!db) return
  const started = Date.now()
  const totals = {}
  // Leave time for an in-flight provider request before the scheduled
  // function's 30-second limit. Unclaimed users stay eligible on the next run.
  const signal = AbortSignal.timeout(21_000)
  const batch = 12
  try {
    while (Date.now() - started < 12_000) {
      const jobs = await result(db.rpc('claim_bite_pushes', { p_limit: batch }).abortSignal(signal))
      const results = await Promise.allSettled(jobs.map(job => sendBite(db, job, vapid, signal)))
      for (const item of results) {
        const status = item.status === 'fulfilled' ? item.value : 'failed'
        totals[status] = (totals[status] || 0) + 1
      }
      if (jobs.length < batch) break
    }
    if (Object.keys(totals).length) console.info('Bite push counts', totals)
  } catch {
    // Never log subscription URLs, tokens, source text or provider responses.
    console.error('Bite push scheduling failed')
  }
}
