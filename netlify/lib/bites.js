import { createClient } from '@supabase/supabase-js'
import { generateLesson } from '../edge-functions/generate.js'
import { BiteLengthError, biteLengths, biteSchema, formatBite } from './bite-text.js'

// Never pass a client-supplied user ID, level or source passage to these helpers.
export function bitesDatabase(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  if (!url || !env.SUPABASE_SERVICE_ROLE_KEY) return null
  return createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

export async function result(query) {
  const { data, error } = await query
  if (error) throw error
  return data
}

export function pushOptions(env = process.env) {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env
  if (!publicKey || !privateKey || !subject) return null
  return { publicKey, privateKey, subject }
}

// A subscription is untrusted input and will later become the target of an
// outbound server request. Only accept known browser push services.
export function pushSubscription(input) {
  if (typeof input?.endpoint !== 'string' || input.endpoint.length > 2048) return null
  let url
  try { url = new URL(input.endpoint) } catch { return null }
  const host = url.hostname
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      url.pathname.length < 2 || url.href !== input.endpoint) return null
  if (!['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com',
    'push.services.mozilla.com'].includes(host) && !host.endsWith('.notify.windows.com') &&
    !host.endsWith('.push.apple.com')) return null
  const { auth, p256dh } = input.keys || {}
  if (typeof auth !== 'string' || typeof p256dh !== 'string' ||
      !/^[\w-]{22}$/.test(auth) || !/^[\w-]{87}$/.test(p256dh) ||
      Buffer.from(p256dh, 'base64url')[0] !== 4) return null
  return { endpoint: url.href, keys: { auth, p256dh } }
}

// These are the stored level values, which differ from the names in the UI.
const levels = { complete_beginner: 'A1', beginner: 'A2', novice: 'B1', intermediate: 'B2', advanced: 'C1' }

// Only these short, fixed explanations may cross the function boundary.
// Do not expose provider errors, generated text or student data.
export class BiteError extends Error {}

async function generateVariant(state, signal, retry = false) {
  const { language, level, length, bite } = state
  if (!Object.hasOwn(levels, level)) throw new BiteError('Choose a level for this language in your profile.')
  if (!Object.hasOwn(biteLengths, length) || !/^[a-z]{2}$/.test(language)) {
    throw new BiteError('Check your learning language and Bite length.')
  }
  const languageName = new Intl.DisplayNames(['en'], { type: 'language' }).of(language)
  const prompt = [
    'Adapt this verified English passage into a tiny reading lesson in ' + languageName +
      ' at CEFR ' + levels[level] + '. Write ' + biteLengths[length].instruction + '.',
    length === 'short'
      ? 'Summarize just the main fact in ONE brief sentence. Aim for under 90 characters. Omit all supporting details.'
      : 'Start with the main fact, then give the supporting details. Use one distinct idea per sentence.',
    'Do not translate the source sentence by sentence. Preserve the meaning, essential qualifiers, names and numbers',
    'of the facts you include. Never invent or repeat information. No intro, heading, markup, URLs or emoji.',
    'Return JSON with a pairs array. Each content field is exactly one complete sentence in ' + languageName + '.',
    'Each translation field is the natural English translation of that sentence only. Include final punctuation.',
    ...(retry ? ['Use exactly ' + biteLengths[length].counts[0] + ' pairs. Keep each sentence under 70 characters.'] : []),
    'Source material: ' + JSON.stringify(bite.content),
  ].join(' ')
  const request = new Request('https://glossia.invalid/api/generate', {
    method: 'POST', signal,
    body: JSON.stringify({ purpose: 'translation', responseFormat: 'json_object', prompt }),
  })
  const response = await generateLesson(request, { get: key => process.env[key] }, biteSchema(length))
  signal.throwIfAborted()
  if (response.status === 500) throw new BiteError('Bite translation isn’t configured on the server.')
  if (response.status === 503) throw new BiteError('The safety check is unavailable. Try again shortly.')
  if (response.status === 422) throw new BiteError('Today’s Bite didn’t pass the safety check.')
  if (!response.ok) throw new BiteError('The translation service couldn’t generate this Bite.')
  const text = await response.text()
  signal.throwIfAborted()
  if (text.includes('\u001e')) throw new BiteError('The translated Bite couldn’t be verified. Try again.')
  try {
    return formatBite(JSON.parse(text)?.pairs, language, length)
  } catch (cause) {
    // One fresh attempt, with the same time budget and safety checks.
    // Neither attempt writes to the cache until all pairs are valid.
    if (cause instanceof BiteLengthError) {
      if (!retry) return generateVariant(state, signal, true)
      throw new BiteError('The translation didn’t match the selected length. Try again.')
    }
    throw new BiteError('The translation was incomplete or repeated itself. Try again.')
  }
}

// Coalesce cache misses in this process. A unique database key arbitrates
// concurrent generation on different server instances.
const pending = new Map()
async function variantFor(db, state, signal) {
  const { language, level, length, bite } = state
  const key = { bite_id: bite.id, revision: bite.revision, language, level, length }
  const read = () => db.from('bite_variants').select('content,translation').match(key).abortSignal(signal)
  const cached = await result(read().maybeSingle())
  if (cached) return cached
  const label = JSON.stringify(key)
  if (!pending.has(label)) {
    const create = async () => {
      const variant = await generateVariant(state, signal)
      const { error } = await db.from('bite_variants').insert({ ...key, ...variant }).abortSignal(signal)
      if (error?.code === '23505') return result(read().single())
      if (error) throw error
      return variant
    }
    pending.set(label, create().finally(() => pending.delete(label)))
  }
  return pending.get(label)
}

export async function prepareBite(db, userId, state, signal) {
  const { bite, date, language, interests } = state
  if (!bite || state.dismissed || state.mode === 'off') return null
  const variant = await variantFor(db, state, signal)
  const confirmed = await result(db.rpc('confirm_bite', {
    p_user_id: userId, p_bite_id: bite.id, p_date: date,
  }).abortSignal(signal))
  if (!confirmed) return null
  return {
    id: bite.id, kind: bite.kind, language,
    topic: bite.interests.find(t => interests?.includes(t)) || bite.interests[0],
    text: variant.content, english: variant.translation,
    sourceName: bite.source_name, sourceUrl: bite.source_url,
  }
}
