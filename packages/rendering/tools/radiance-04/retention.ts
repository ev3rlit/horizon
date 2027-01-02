/** Match the inspector and JS-call count across an empty page, one continuing
 * owner, and repeated creation. Change the cycle count, not the number of CDP
 * expressions submitted per checkpoint. No weak reference or per-frame ledger. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { withGpuPage } from '../gpu-page'
import { within } from '../gpu-guard'
import { waitForSlot } from './slot'
import { observePressure, pressure } from './context-limit'
import type { ScreenHost } from '../../tests/gpu/radiance-screen.entry'
import { sha } from '../radiance-continuous-ledger'
import { captureShallowBytes } from './heap-snapshot'

type Page = typeof globalThis &
  ScreenHost & { currentScreen?: Awaited<ReturnType<ScreenHost['openScreen']>> }
const [api, id, action] = process.argv.slice(2),
  trial = Number(id)
assert(api === 'webgpu' || api === 'webgl2')
assert(['idle', 'hold', 'reopen'].includes(action) && [1, 2, 3].includes(trial))
let build = ''
await waitForSlot()
const report = await withGpuPage(
  'packages/rendering/tests/gpu/radiance-screen.entry.ts',
  (page, { browser }) =>
    within('repeated cold owners', 155000, async () => {
      const warnings = observePressure(page)
      const client = await page.context().newCDPSession(page)
      await client.send('HeapProfiler.enable')
      const measure = async (cycle: number, closed: boolean, uploads: number) => {
        for (let i = 0; i < 2; i++) {
          await page.evaluate(
            () =>
              new Promise<number>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          )
          await client.send('HeapProfiler.collectGarbage')
        }
        const usage = await client.send('Runtime.getHeapUsage')
        const dom = await client.send('Memory.getDOMCounters')
        const shallow = await captureShallowBytes(client)
        return { cycle, closed, uploads, usage, dom, shallow }
      }
      const samples = [await measure(0, false, 0)]
      let at = 0
      for (const cycle of [1, 10, 20, 40, 80]) {
        const uploads: number = await page.evaluate(
          async ({ api, action, n }) => {
            if (api !== 'webgpu' && api !== 'webgl2') throw Error('Unknown backend')
            const g = globalThis as Page
            let sum = 0
            for (let j = 0; j < n; j++) {
              if (action !== 'idle' && !g.currentScreen) g.currentScreen = await g.openScreen(api)
              for (let i = 0; i < 12; i++) {
                await new Promise<number>((resolve) => requestAnimationFrame(resolve))
                if (g.currentScreen) sum += g.currentScreen.draw(719).uploadBytes
              }
              if (action === 'reopen') {
                g.currentScreen!.dispose()
                g.currentScreen = undefined
                document.body.replaceChildren()
              }
            }
            return sum
          },
          { api, action, n: cycle - at },
        )
        const expected = action === 'idle' ? 0 : action === 'hold' ? Number(!at) : cycle - at
        assert.equal(uploads, expected * 526776)
        at = cycle
        samples.push(await measure(at, false, uploads))
      }
      await page.evaluate(() => {
        const g = globalThis as Page
        g.currentScreen?.dispose()
        g.currentScreen = undefined
        document.body.replaceChildren()
      })
      samples.push(await measure(at, true, 0))
      await client.detach()
      return {
        api,
        trial,
        session: randomUUID(),
        action,
        browser: browser.version(),
        build,
        samples,
        warnings,
      }
    }),
  {
    gpu: 'profile',
    allow: api === 'webgl2' && action === 'reopen' ? pressure : undefined,
    viewport: { width: 1920, height: 1080 },
    plugins: [
      {
        name: 'retention-ledger',
        setup(builder) {
          builder.onEnd((result) => {
            if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
          })
        },
      },
    ],
  },
)
console.log(JSON.stringify(report))
