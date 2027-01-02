/** Isolated forced-GC experiment. Never mix these observations with cadence trials. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { withGpuPage } from '../gpu-page'
import { within } from '../gpu-guard'
import { sha } from '../radiance-continuous-ledger'
import type { Submission } from '../radiance-continuous-check'
import type { lab, ScreenHost } from '../../tests/gpu/radiance-screen.entry'

type Screen = Awaited<ReturnType<ScreenHost['openScreen']>>
type Context = typeof globalThis &
  ScreenHost & {
    lab: typeof lab
    fixture?: ReturnType<typeof lab>
    instrument?: { screen: Screen; rows: Submission[] }
  }
const [api, run, policy] = process.argv.slice(2)
assert(api === 'webgpu' || api === 'webgl2')
assert(['1', '2', '3'].includes(run))
assert(policy === 'retain' || policy === 'discard')
const session = randomUUID()
const entry = {
  contents: "import { lab } from './radiance-screen.entry';globalThis.lab=lab",
  resolveDir: resolve('packages/rendering/tests/gpu'),
}
let build = ''
const result = await withGpuPage(
  entry,
  (page, { browser }) =>
    within('stationary-heap', 130000, async () => {
      const client = await page.context().newCDPSession(page)
      const usage = () => client.send('Runtime.getHeapUsage')
      const sample = async (stage: string) => {
        const before = await usage()
        await client.send('HeapProfiler.collectGarbage')
        const after = await usage()
        return { stage, before, after }
      }
      const samples = [await sample('empty')]
      const field = await page.evaluate(() => {
        const ctx = globalThis as Context
        ctx.fixture = ctx.lab()
        const tiles = ctx.fixture.tiles
        return { pages: tiles.pages.length, cells: tiles.pages.length * tiles.spec.side ** 3 }
      })
      samples.push(await sample('field'))
      await page.evaluate(() => {
        const ctx = globalThis as Context
        ctx.fixture!.source.release()
        ctx.fixture!.grant.revoke()
        delete ctx.fixture
      })
      samples.push(await sample('releaseField'))
      const first = await page.evaluate(async (api) => {
        if (api !== 'webgpu' && api !== 'webgl2') throw Error('Unknown backend')
        const ctx = globalThis as Context
        const screen = await ctx.openScreen(api)
        ctx.instrument = { screen, rows: [] }
        document.body.style.cssText = 'margin:0;overflow:hidden'
        return screen.draw(719)
      }, api)
      const block = (count: number, retain: boolean) =>
        page.evaluate(
          async ({ count, retain }) => {
            const { screen, rows } = (globalThis as Context).instrument!
            const canvas = document.querySelector('canvas')!
            const heap = performance as Performance & { memory?: { usedJSHeapSize: number } }
            let bytes = 0,
              last = 0,
              first = 0,
              max = 0,
              min = Infinity
            for (let i = 0; i < count; i++) {
              const rafMs = await new Promise<number>((ok) => requestAnimationFrame(ok))
              const issueMs = performance.now()
              const draw = screen.draw(719)
              const row = {
                ...draw,
                tick: 719,
                rafMs,
                issueMs,
                returnMs: performance.now(),
                heapBytes: i % 60 === 0 ? (heap.memory?.usedJSHeapSize ?? null) : null,
                width: canvas.width,
                height: canvas.height,
                visible: document.visibilityState === 'visible',
              }
              if (
                !row.visible ||
                row.width !== 1920 ||
                row.height !== 1080 ||
                draw.revision !== 720 ||
                (i && draw.frame !== last + 1)
              )
                throw Error('Stationary input drift')
              if (retain) rows.push(row)
              bytes += draw.uploadBytes
              last = draw.frame
              if (!i) first = last
              max = Math.max(max, draw.estimatedBytes)
              min = Math.min(min, draw.estimatedBytes)
            }
            return { first, last, bytes, retained: rows.length, min, max }
          },
          { count, retain },
        )
      const warm = await block(180, false)
      samples.push(await sample('warm'))
      const blocks: (typeof warm)[] = []
      for (let i = 1; i <= 6; i++) {
        const b = await block(600, policy === 'retain')
        assert.equal(b.first, (blocks.at(-1) ?? warm).last + 1)
        assert.equal(b.retained, policy === 'retain' ? 600 * i : 0)
        blocks.push(b)
        samples.push(await sample('frame' + 600 * i))
      }
      await page.evaluate(() => {
        ;(globalThis as Context).instrument!.rows.length = 0
      })
      samples.push(await sample('clear'))
      await page.evaluate(async () => {
        const ctx = globalThis as Context
        ctx.instrument!.screen.dispose()
        delete ctx.instrument
        document.body.replaceChildren()
        await new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))
      })
      samples.push(await sample('dispose'))
      await client.detach()
      return {
        session,
        api,
        trial: Number(run),
        policy,
        browser: browser.version(),
        build,
        field,
        first,
        warm,
        blocks,
        samples,
      }
    }),
  {
    gpu: 'profile',
    viewport: { width: 1920, height: 1080 },
    plugins: [
      {
        name: 'heap-measure',
        setup(builder) {
          builder.onEnd((result) => {
            if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
          })
        },
      },
    ],
  },
)
console.log(JSON.stringify(result))
