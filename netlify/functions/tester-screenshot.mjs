import { bitesDatabase } from '../lib/bites.js'
import { imageBucket, isId, readJpeg, screenshotsEnabled } from '../lib/feedback-images.js'

const reply = status => Response.json({ ok: status === 200 }, {
  status, headers: { 'Cache-Control': 'no-store' },
})

export default async function uploadScreenshot(request, context) {
  if (!screenshotsEnabled(context)) return reply(404)
  if (request.method !== 'POST') return reply(405)
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply(401)
  const requestId = request.headers.get('x-glossia-feedback-id')
  if (!isId(requestId)) return reply(400)
  try {
    const bytes = await readJpeg(request)
    if (!bytes) return reply(400)
    // The authenticated user never owns the Storage object, which otherwise
    // could prevent deletion of their Auth account. Never accept a caller UID.
    const db = bitesDatabase()
    if (!db) return reply(503)
    const { data, error } = await db.auth.getUser(token)
    const uid = data?.user?.id
    if (error || !isId(uid)) return reply(401)
    const check = await db.rpc('feedback_upload_allowed', {
      p_auth_id: uid, p_request_id: requestId,
    })
    if (check.error) return reply(503)
    if (check.data !== true) return reply(403)
    const bucket = db.storage.from(imageBucket)
    const path = uid + '/' + requestId + '.jpg'
    const upload = await bucket.upload(path, bytes, {
      contentType: 'image/jpeg', cacheControl: '0', upsert: false,
    })
    if (!upload.error) return reply(200)
    // A previous upload may have succeeded even when its response was lost.
    // Never replace the existing object or silently reuse different bytes.
    if (![400, 409].includes(upload.error.status) &&
        !['400', '409', 'Duplicate', 'ResourceAlreadyExists'].includes(String(upload.error.statusCode))) return reply(503)
    const existing = await bucket.download(path)
    if (existing.error || !existing.data) return reply(503)
    if (existing.data.size !== bytes.length || !bytes.equals(Buffer.from(await existing.data.arrayBuffer()))) {
      return reply(409)
    }
    return reply(200)
  } catch {
    return reply(503)
  }
}
