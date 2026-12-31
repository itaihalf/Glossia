import { bitesDatabase, result } from '../lib/bites.js'
import { imageBucket, isImagePath, screenshotsEnabled } from '../lib/feedback-images.js'

// Run after the 03:35 UTC report cleanup. Use Storage's API to remove both
// metadata and bytes. The query never offers files that can still be linked.
export const config = { schedule: '15 4 * * *' }

export async function purgeFeedbackImages(db) {
  const signal = AbortSignal.timeout(20000)
  for (let batch = 0; batch < 10; batch++) {
    const rows = await result(db.rpc('stale_feedback_images').abortSignal(signal))
    if (!rows.length) return
    const paths = rows.map(row => row.path)
    if (paths.length > 100 || !paths.every(isImagePath)) throw Error('Unexpected feedback attachment path')
    await result(db.storage.from(imageBucket).remove(paths))
    if (rows.length < 100) return
  }
}

export default async function cleanupScreenshots(_request, context) {
  if (context?.deploy?.context !== 'production' && !screenshotsEnabled(context) &&
      process.env.TESTER_SCREENSHOT_CLEANUP !== 'true') return
  try {
    const db = bitesDatabase()
    if (!db) throw Error()
    await purgeFeedbackImages(db)
  } catch {
    // The next scheduled pass retries. Do not log paths, IDs, or response bodies.
    throw Error('Feedback screenshot cleanup failed')
  }
}
