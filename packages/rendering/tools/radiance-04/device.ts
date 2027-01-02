/** Matched FHD throughput controls, followed separately by the 03 device mean probe.
 * Neither compares independent shadow rays for every cell. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { withGpuPage } from '../gpu-page'
import { within } from '../gpu-guard'
import { inspectSubmissions, type Submission } from '../radiance-continuous-check'
import { sha } from '../radiance-continuous-ledger'
import { median } from './measure'
import type { ScreenHost } from '../../tests/gpu/radiance-screen.entry'
import type { Scope } from '../../tests/gpu/radiance-scale.entry'

const [api, id, mode] = process.argv.slice(2)
const trial = Number(id)
assert(['webgpu', 'webgl2'].includes(api))
assert(['full', 'summaries', 'mean'].includes(mode))
assert([1, 2, 3].includes(trial))
const session = randomUUID()
let build = ''
const report = await withGpuPage(
  'packages/rendering/tests/gpu/radiance-' + (mode === 'mean' ? 'scale' : 'screen') + '.entry.ts',
  (page, { browser }) =>
    within('device', 110000, async () => {
      const context = { session, api, trial, mode, browser: browser.version(), build, seed: 703, hz: 60 }
      if (mode === 'mean') {
        const methods = ['full', 'summaries'] as const
        const runs: Awaited<ReturnType<Scope['tileMean']>>[] = []
        for (const method of trial === 2 ? methods.toReversed() : methods) {
          const result = await page.evaluate(
            ({ api, method }) => {
              if (api !== 'webgpu' && api !== 'webgl2') throw Error('Invalid device')
              return (globalThis as unknown as Scope).tileMean(api, { mode: method })
            },
            { api, method },
          )
          runs.push(result)
        }
        const profile = api + '/equal.131072'
        const control = (method: string) => {
          const r = runs.find((r) => r.mode === method)!
          const warm = r.frames.slice(1)
          const valid = (ms: number | null) => {
            assert(ms !== null && ms >= 0)
            return ms
          }
          return {
            profile,
            cpuMs: median(warm.map((f) => valid(f.cpuMs) + f.prepMs)),
            gpuMs: median(warm.map((f) => valid(f.gpuMs))),
            setupMs: r.setupMs,
          }
        }
        const costs = { profile, tree: control('summaries'), full: control('full') }
        const selected = await page.evaluate(
          ({ api, costs }) => {
            if (api !== 'webgpu' && api !== 'webgl2') throw Error('Invalid device')
            return (globalThis as unknown as Scope).tileMean(api, {
              mode: 'auto',
              costs,
              budget: { deviceBytes: 528400, bottleneck: 'gpuMs' },
            })
          },
          { api, costs },
        )
        if (costs.tree.gpuMs !== costs.full.gpuMs)
          assert.equal(selected.mode, costs.tree.gpuMs < costs.full.gpuMs ? 'summaries' : 'full')
        for (const r of [...runs, selected]) {
          assert.deepEqual(
            r.frames.map((f) => f.cpu),
            runs[0].frames.map((f) => f.gpu),
          )
          assert.deepEqual(
            r.frames.map((f) => f.upload),
            r.mode === 'full' ? [131072, 1, 512, 0, 131072, 131072] : [512, 1, 1, 0, 256, 256],
          )
          for (const f of r.frames) assert.equal(f.cpu, f.gpu)
        }
        return { ...context, runs, costs, selected }
      }
      const samples = await page.evaluate(
        async ({ api, mode }) => {
          if ((api !== 'webgpu' && api !== 'webgl2') || (mode !== 'full' && mode !== 'summaries'))
            throw Error('Invalid route')
          document.body.style.cssText = 'margin:0;overflow:hidden'
          const start = performance.now()
          const screen = await (globalThis as unknown as ScreenHost).openScreen(api, false, mode)
          const openMs = performance.now() - start
          const canvas = document.querySelector('canvas')!
          const rows: Submission[] = []
          try {
            do {
              const rafMs = await new Promise<number>((ok) => requestAnimationFrame(ok))
              const issueMs = performance.now()
              const draw = screen.draw(719)
              rows.push({
                ...draw,
                tick: 719,
                rafMs,
                issueMs,
                returnMs: performance.now(),
                heapBytes: null,
                visible: document.visibilityState === 'visible',
                width: canvas.width,
                height: canvas.height,
              })
            } while (rows.at(-1)!.rafMs - rows[0].rafMs < 60000)
            return { openMs, ratio: devicePixelRatio, origin: performance.timeOrigin, rows }
          } finally {
            screen.dispose()
          }
        },
        { api, mode },
      )
      assert.equal(samples.ratio, 1)
      const metrics = inspectSubmissions('still', samples.rows)
      assert.equal(metrics.overall.uploadBytes, samples.rows[0].uploadBytes)
      return { ...context, ...samples, metrics }
    }),
  {
    gpu: 'profile',
    viewport: { width: 1920, height: 1080 },
    plugins: [
      {
        name: 'device-ledger',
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
