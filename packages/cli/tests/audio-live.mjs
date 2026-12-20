import { verifyBrowserAudio } from './browser-audio.mjs'
const result = await verifyBrowserAudio()
console.log(JSON.stringify(result, null, 2))
if (process.argv.includes('--strict-fade') && result.fade.beforeFade > 1e-6)
  throw Error('Audio level changed before the scheduled fade')
