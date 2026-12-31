import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { withGpuLock } from '../../../packages/rendering/tools/gpu-guard.ts'

/** Let another user of the shared device finish before acquiring the guard.
 * Never take over a lock or retry a reserved measurement. */
export async function onDevice(work, { timing = true } = {}) {
  const lock = join(tmpdir(), 'everlight-execution-gpu.lock')
  const until = Date.now() + 240000
  let quiet = 0
  while (quiet < 8 && Date.now() < until) {
    quiet = existsSync(lock) ? 0 : quiet + 1
    await delay(500)
  }
  await withGpuLock(async () => {
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      args: timing ? ['--enable-webgpu-developer-features'] : [],
    })
    try {
      await work(browser)
    } finally {
      await browser.close()
    }
  })
}
