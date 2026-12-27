// Run once per deployment environment. Never print private credentials to logs.
import { writeFileSync } from 'node:fs'
import webpush from 'web-push'

const path = new URL('../.env.bites.local', import.meta.url)
const { publicKey, privateKey } = webpush.generateVAPIDKeys()
try {
  writeFileSync(path, [
    'VAPID_SUBJECT=mailto:glossia.app.support@gmail.com',
    'VAPID_PUBLIC_KEY=' + publicKey,
    'VAPID_PRIVATE_KEY=' + privateKey,
    '',
  ].join('\n'), { flag: 'wx', mode: 0o600 })
  console.log('Saved Web Push credentials in .env.bites.local. Keep this file private.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('Existing .env.bites.local left unchanged. Reuse the original key pair.')
  process.exitCode = 1
}
