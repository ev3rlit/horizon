// The shared guard can time out while somebody else holds the device.
// Repeat only admission, never a submitted job. The existing 90 s cap stays inside the guard.
import { browserJob as guarded } from '../../../../rendering/precomputed-lighting/evidence/04/browser.mjs'
import { setTimeout as releaseDevice } from 'node:timers/promises'
let lastRelease = -Infinity
export async function browserJob(root, path, r, job) {
  // The shared guard checks every 450 ms. Avoid taking the next turn from a waiting peer.
  const remaining = lastRelease + 500 - performance.now()
  if (remaining > 0) await releaseDevice(remaining)
  for (;;) {
    try {
      const result = await guarded(root, path, r, job)
      lastRelease = performance.now()
      return result
    } catch (err) {
      if (r.admittedAt || !/^GPU lock is held|^A GPU test or headless browser/.test(err.message))
        throw err
      ;(r.waits ??= []).push({ at: new Date().toISOString(), reason: err.message })
      console.log('device busy before admission', path)
    }
  }
}
