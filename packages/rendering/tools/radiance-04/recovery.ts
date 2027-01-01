/** Count API resource handles at device/context boundaries. These counters
 * cannot tell when a browser driver retires physical allocations. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { withGpuPage } from '../gpu-page'
import type { RecoveryHost } from './recovery.entry'
import { sha } from '../radiance-continuous-ledger'
const [backend, trial] = process.argv.slice(2)
assert(backend === 'webgpu' || backend === 'webgl2')
assert(['1', '2', '3'].includes(trial))
const session = randomUUID()
let build = ''
const report = await withGpuPage(
  'packages/rendering/tools/radiance-04/recovery.entry.ts',
  async (page, { browser }) => {
    const events = await page.evaluate(
      (api) => (globalThis as unknown as RecoveryHost).trackRecovery(api),
      backend,
    )
    return { build, browser: browser.version(), ...events }
  },
  {
    allow: /CONTEXT_LOST_WEBGL|context lost/i,
    plugins: [
      {
        name: 'recovery-ledger',
        setup(builder) {
          builder.onEnd((result) => {
            if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
          })
        },
      },
    ],
  },
)
const { screen } = report
assert.equal(screen.leaks, 0)
assert.equal(screen.max, 0)
assert.equal(screen.invalid, 'render.deviceLost')
assert.deepEqual(screen.bytes, [526776, 526776, 526776, 32])
for (const loss of [screen.first, screen.second]) {
  assert(loss.renewed && loss.replaced)
  assert.equal(loss.next, loss.previous + 1)
}
console.log(JSON.stringify({ session, api: backend, trial: Number(trial), ...report }))
