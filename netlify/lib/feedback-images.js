// Shared by the upload handler, cleanup worker and private dashboard.
export const imageBucket = 'tester-screenshots'
export const imageLimit = 1_000_000
// Netlify supplies the deploy context. Local development needs an explicit opt-in.
// An explicit false is an emergency off switch, including in production.
export function screenshotsEnabled(context, env = process.env) {
  const deploy = context?.deploy?.context
  if (deploy === 'production') return env.TESTER_SCREENSHOTS_ENABLED !== 'false'
  return (!deploy || deploy === 'dev') && env.TESTER_SCREENSHOTS_ENABLED === 'true'
}

export const isId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)

export function isImagePath(value) {
  if (typeof value !== 'string' || !value.endsWith('.jpg')) return false
  const parts = value.slice(0, -4).split('/')
  return parts.length === 2 && parts.every(isId)
}

export async function readJpeg(message) {
  if (message.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/jpeg' ||
      Number(message.headers.get('content-length')) > imageLimit || !message.body) return null
  const chunks = []
  let size = 0
  for await (const chunk of message.body) {
    size += chunk.length
    if (size > imageLimit) return null
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks, size)
  if (size < 6 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return null
  return bytes
}
