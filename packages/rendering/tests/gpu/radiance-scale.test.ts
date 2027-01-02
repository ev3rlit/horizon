import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { tiles } from 'everlight-engine/field'
import { tiledBandPass } from '../../src/radiance/device-scale'
import { withGpuPage } from './harness'
import type { Scope } from './radiance-scale.entry'

const entry = fileURLToPath(new URL('./radiance-scale.entry.ts', import.meta.url))
test('Incompatible units, incomplete coverage, byte budgets, stale frames and negative radiance reject', () => {
  const scope = { id: 'Room', generation: 1 }
  const spec = {
    scope,
    revision: 0,
    at: 0,
    originRevision: 0,
    origin: [0, 0, 0],
    counts: [2, 1, 1],
    side: 1,
    cellM: 1,
    unit: 'W/(m^2*sr)',
    missing: 'unknown',
  } as const
  const absent = tiles(spec, [])
  assert(absent.ok)
  assert.throws(() => tiledBandPass(absent.value, 'visible'))
  const zero = tiles({ ...spec, missing: 'zero' }, [])
  assert(zero.ok)
  const unit = tiles({ ...spec, missing: 'zero', unit: 'W/m^2' }, [])
  assert(unit.ok)
  assert.throws(() => tiledBandPass(unit.value, 'visible'))
  assert.throws(() => tiledBandPass(zero.value, 'visible', { maxBytes: 0 }))
  const pass = tiledBandPass(zero.value, 'visible')
  const edit = (v: number) =>
    pass.edit({
      scope,
      unit: spec.unit,
      at: 1,
      baseRevision: 0,
      pages: [{ index: [0, 0, 0], values: [v] }],
    })
  assert.throws(() => edit(-1))
  assert.equal(pass.field, zero.value)
  edit(1)
  assert.throws(() => edit(2))
  assert.throws(() => pass.guard(zero.value))
})
for (const backend of ['webgpu', 'webgl2'] as const)
  test('131072 radiance cells, page edits and GPU readback on ' + backend, async (t) => {
    const reports = await withGpuPage(entry, async (page) => {
      const results: Awaited<ReturnType<Scope['tileMean']>>[] = []
      for (const mode of ['full', 'summaries'] as const)
        results.push(
          await page.evaluate(
            ({ api, method }) => (globalThis as unknown as Scope).tileMean(api, { mode: method }),
            { api: backend, method: mode },
          ),
        )
      // Fit the steady-state device cost on these two runs. The selected
      // document must work on a fresh device, including its initial upload.
      const profile = backend + '.131072.fhd.mean'
      const measure = (run: (typeof results)[number]) => {
        const warmed = run.frames.slice(1)
        const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
        const gpu = warmed.map((f) => f.gpuMs)
        if (!gpu.every((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms)))
          throw Error('Missing GPU measurement')
        return {
          profile,
          setupMs: run.setupMs,
          cpuMs: median(
            warmed.map((f) => {
              if (f.cpuMs === null) throw Error('Missing CPU measurement')
              return f.cpuMs + f.prepMs
            }),
          ),
          gpuMs: median(gpu),
        }
      }
      const costs = { profile, full: measure(results[0]), tree: measure(results[1]) }
      const selected = await page.evaluate(
        ({ api, costs }) =>
          (globalThis as unknown as Scope).tileMean(api, {
            mode: 'auto',
            costs,
            budget: { deviceBytes: 528400, bottleneck: 'gpuMs' },
          }),
        { api: backend, costs },
      )
      if (costs.tree.gpuMs !== costs.full.gpuMs)
        assert.equal(selected.mode, costs.tree.gpuMs < costs.full.gpuMs ? 'summaries' : 'full')
      results.push(selected)
      return results
    })
    t.diagnostic(JSON.stringify(reports))
    for (const { mode, frames } of reports) {
      for (const row of frames) {
        assert.equal(row.gpu, row.cpu)
        assert.equal(row.upload + row.reused, mode === 'full' ? 131072 : 512)
      }
      assert.notEqual(frames[0].gpu, frames[1].gpu)
      assert.equal(frames[1].gpu - frames[0].gpu, 8 / 131072)
      assert(frames[2].gpu < frames[1].gpu)
      assert.equal(frames[4].gpu, 0)
      assert.equal(frames[0].gpu, frames[5].gpu)
      assert.deepEqual(
        frames.map((x) => x.upload),
        mode === 'full' ? [131072, 1, 512, 0, 131072, 131072] : [512, 1, 1, 0, 256, 256],
      )
    }
    assert.deepEqual(
      reports[0].frames.map((f) => f.gpu),
      reports[1].frames.map((f) => f.gpu),
    )
  })
