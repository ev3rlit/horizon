/** Native timing with no readback, plus a separate one-pixel diagnostic. */
import assert from 'node:assert/strict'
import { apis, archive, checkGroup, passes } from './archive'
import { median } from './measure'
import { inspectSubmissions, type Submission } from '../radiance-continuous-check'
import type { Scope } from '../../tests/gpu/radiance-scale.entry'

const [folder, out] = process.argv.slice(2)
const routes = ['full', 'summaries'] as const
type Device = {
  trial: number
  session: string
  browser: string
  build: string
  api: string
  mode: string
  seed: number
  hz: number
}
type Input = Device & {
  ratio: number
  origin: number
  rows: Submission[]
  metrics: ReturnType<typeof inspectSubmissions>
  openMs: number
}
type Probe = Awaited<ReturnType<Scope['tileMean']>>
type Mean = Device & {
  runs: Probe[]
  selected: Probe
  costs: { tree: { gpuMs: number }; full: { gpuMs: number } }
}
const file = (api: string, trial: number, mode: string) =>
  ['device', api, trial, mode].join('-') + '.json'
const raw = archive(
  folder,
  apis.flatMap((api) => passes.flatMap((i) => [...routes, 'mean'].map((mode) => file(api, i, mode)))),
)
const sessions = new Set<string>(),
  browser = new Set<string>(),
  origins = new Set<number>()
function group<T extends Device>(api: string, mode: string) {
  const runs: T[] = passes.map((trial) => JSON.parse(raw.get(file(api, trial, mode))))
  checkGroup(runs)
  for (const [i, x] of runs.entries()) {
    assert(x.api === api && x.trial === i + 1 && x.mode === mode && x.seed === 703 && x.hz === 60)
    assert(!sessions.has(x.session))
    sessions.add(x.session)
    browser.add(x.browser)
    assert(x.build && x.build === runs[0].build)
  }
  return runs
}
const reports = apis.map((api) => {
  const probe = group<Mean>(api, 'mean').map(({ trial, runs, selected, costs }) => {
    assert.equal(runs.length, 2)
    const full = runs.find((x) => x.mode === 'full')!
    const summaries = runs.find((x) => x.mode === 'summaries')!
    for (const x of [full, summaries, selected]) {
      assert.equal(x.backend, api)
      assert.deepEqual(
        x.frames.map((f) => f.upload),
        x.mode === 'full' ? [131072, 1, 512, 0, 131072, 131072] : [512, 1, 1, 0, 256, 256],
      )
      assert.deepEqual(
        x.frames.map((f) => f.gpu),
        full.frames.map((f) => f.cpu),
      )
      for (const row of x.frames) {
        assert.equal(row.gpu, row.cpu)
        assert.equal(row.reused + row.upload, x.mode === 'full' ? 131072 : 512)
      }
    }
    if (costs.tree.gpuMs !== costs.full.gpuMs)
      assert.equal(selected.mode, costs.tree.gpuMs < costs.full.gpuMs ? 'summaries' : 'full')
    return {
      trial,
      selected: selected.mode,
      costs,
      full: full.frames.map((f) => f.upload * 4),
      summaries: summaries.frames.map((f) => f.upload * 4),
    }
  })
  const fhd = routes.map((mode) => {
    const runs = group<Input>(api, mode)
    const timing = runs.map((x) => {
      assert(x.ratio === 1 && !origins.has(x.origin))
      origins.add(x.origin)
      const r = inspectSubmissions('still', x.rows)
      assert.deepEqual(x.metrics, r)
      assert.equal(r.overall.uploadBytes, x.rows[0].uploadBytes)
      assert.equal(r.display.status, 'display.unknown')
      return {
        trial: x.trial,
        openMs: x.openMs,
        frames: r.frames,
        uploadBytes: r.overall.uploadBytes,
        estimatedBytes: r.overall.estimatedBytes?.max,
        missing: r.gpuMissing,
        gpu: r.overall.gpuMs,
        cpu: r.overall.cpuMs,
      }
    })
    const gpu = timing.map((x) => x.gpu?.p95)
    return {
      mode,
      build: runs[0].build,
      gpu95: gpu.every((t): t is number => t !== undefined) ? median(gpu) : null,
      timing,
    }
  })
  assert.equal(fhd[0].build, fhd[1].build)
  const ratio = fhd[0].gpu95 && fhd[1].gpu95 ? fhd[1].gpu95 / fhd[0].gpu95 : null
  return { api, fhd, ratio, probe }
})
assert.equal(browser.size, 1)
raw.save(out)
console.log(JSON.stringify(reports, null, 2))
