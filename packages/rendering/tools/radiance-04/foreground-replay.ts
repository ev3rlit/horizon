/** Verify pressure from an independent moving cut beside each FHD submission. */
import assert from 'node:assert/strict'
import { archive, apis, checkGroup, passes } from './archive'
import { median } from './measure'
import { inspectSubmissions, type Submission } from '../radiance-continuous-check'
import { sha } from '../radiance-continuous-ledger'
import { courses, command, type Course, type Driver } from './foreground'

type Row = ReturnType<Driver['step']>
type Host = {
  trial: number
  session: string
  timeOrigin: number
  api: string
  host: string
  kind: string
  course: Course
  browser: string
  fixture: string
  seed: number
  hz: number
  ratio: number
  inputHash: string
  movement: string
  commands: string
  rows: Submission[]
  observations: Row[]
  setup: Driver['setup']
  summary: ReturnType<typeof inspectSubmissions>
}
const [folder, out] = process.argv.slice(2)
const views = ['editor', 'standalone']
const cohorts = apis.flatMap((api) =>
  views.flatMap((host) => courses.map((course) => ({ api, host, course }))),
)
const name = (api: string, trial: number, host: string, course: string) =>
  ['foreground', api, trial, host, course].join('-') + '.json'
const raw = archive(
  folder,
  cohorts.flatMap(({ api, host, course }) => passes.map((i) => name(api, i, host, course))),
)
const origins = new Set<number>(),
  sessions = new Set<string>(),
  versions = new Set<string>()
// Independent flux of complete eleven- and five-element periods. Each moving emitter has half the area.
function fixed(n: number) {
  let sum = Math.floor(n / 11) * 66
  for (let i = 0; i < n % 11; i++) sum += 1 + ((703 + i) % 11)
  return sum
}
const peak = fixed(100000)
export function expected(course: Course, i: number) {
  const turn = course === 'turn' && ((i >= 180 && i < 360) || i >= 540)
  const off = i % 36 >= 9 && i % 36 < 27
  const lost = off ? (course === 'district' ? 1000 : course === 'blackout' ? 100000 : 0) : 0
  let flux = peak - fixed(lost)
  for (let k = 0; k < 5 && lost !== 100000; k++) flux += 1000 * (1 + ((k + i / 60 + 703) % 5))
  return { value: flux / Math.sqrt(turn ? 3 : 2), active: lost === 100000 ? 0 : 110000 - lost }
}
function duration(rows: Row[]) {
  const order = rows.map((x) => x.totalMs).sort((a, b) => a - b)
  const percentile = (fraction: number) => order[Math.ceil(fraction * order.length) - 1]
  return {
    n: rows.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: order.at(-1)!,
  }
}
const summaries = cohorts.map(({ api, host, course }) => {
  const cohort: Host[] = passes.map((i) => JSON.parse(raw.get(name(api, i, host, course))))
  checkGroup(cohort)
  const runs = cohort.map((r, j) => {
    assert.equal(r.api, api)
    assert.equal(r.host, host)
    assert.equal(r.course, course)
    assert.equal(r.trial, j + 1)
    assert.equal(r.seed, 703)
    assert(r.kind === 'motion' && r.hz === 60 && r.ratio === 1)
    assert(!sessions.has(r.session) && !origins.has(r.timeOrigin))
    origins.add(r.timeOrigin)
    sessions.add(r.session)
    assert(r.fixture && r.browser && r.movement)
    const frames = r.rows
    assert.equal(sha(JSON.stringify(frames.map((x) => x.tick))), r.inputHash)
    assert.equal(sha(JSON.stringify(frames.map((x) => command(course, x.tick)))), r.commands)
    const result = inspectSubmissions(
      'motion',
      frames.map((x) =>
        x.gpuFrame !== null && x.gpuFrame < frames[0].frame ? { ...x, gpuMs: null, gpuFrame: null } : x,
      ),
    )
    assert.deepEqual(result, r.summary)
    assert.equal(result.display.status, 'display.unknown')
    assert.equal(result.overall.uploadBytes, 719 * 32)
    assert.equal(r.observations.length, 720)
    let worst = 0
    const events: Row[] = [],
      normal: Row[] = []
    const extent = course === 'district' ? 1000 : course === 'blackout' ? 100000 : 0
    const samples = r.setup.samples
    assert.equal(samples.length, extent ? 32 : 16)
    const decisions = new Map<number, string>()
    for (const [key, profile] of r.setup.profiles ?? []) {
      const affected = 10000 + Math.floor(key / 2)
      const off = key % 2 === 1
      const ms = (method: 'patch' | 'replace') => {
        const measured = samples.filter(
          (s) => !s.warm && s.affected === affected && s.off === off && s.method === method,
        )
        assert.equal(measured.length, 3)
        return median(measured.map((x) => x.totalMs))
      }
      const { sample } = profile
      assert.equal(sample.count, 110000)
      assert.equal(sample.affected, affected)
      assert.equal(profile.profile, sample.profile)
      assert.equal(sample.patchMs, ms('patch'))
      assert.equal(sample.replaceMs, ms('replace'))
      assert.equal(profile.stageBytes, samples.find((x) => x.method === 'replace')!.written)
      decisions.set(key, sample.patchMs <= sample.replaceMs ? 'patch' : 'replace')
    }
    if (r.setup.profiles) assert.equal(decisions.size, extent ? 4 : 2)
    const fixed = r.setup.fixed
    assert(fixed === undefined || fixed === 'patch' || fixed === 'replace')
    versions.add([r.fixture, r.movement, r.browser, fixed].filter(Boolean).join('/'))
    for (const [tick, x] of r.observations.entries()) {
      const ref = expected(course, tick)
      const error = Math.abs(x.value - ref.value)
      assert(error <= 1e-9 * Math.max(1, Math.abs(ref.value)))
      assert.equal(x.active, ref.active)
      if (!ref.active) assert.equal(x.value, 0)
      worst = Math.max(worst, error)
      const affected = !tick ? 0 : 10000 + (tick % 18 === 9 ? extent : 0)
      const key = (affected - 10000) * 2 + Number(extent !== 0 && tick % 36 >= 9 && tick % 36 < 27)
      assert.equal(
        x.method,
        tick ? (fixed ?? (r.setup.profiles ? decisions.get(key) : 'patch')) : 'patch',
      )
      assert.equal(x.revision, tick)
      assert.equal(x.evaluated + x.skipped, 110000)
      assert.equal(x.changed, x.method === 'replace' ? 110000 : affected)
      assert(x.reused <= x.pages && x.peak <= 8 * 1024 * 1024)
      assert(x.editMs >= 0 && x.copyMs >= 0 && x.readMs >= 0)
      assert(Math.abs(x.totalMs - x.editMs - x.copyMs - x.readMs) < 1e-7)
      assert(x.totalMs <= frames[tick].returnMs - frames[tick].issueMs + 1e-7)
      if (tick) (affected > 10000 ? events : normal).push(x)
    }
    assert.equal(events.length, extent ? 40 : 0)
    const stats = (xs: Row[]) =>
      xs.length
        ? { ...duration(xs), replacements: xs.filter((x) => x.method === 'replace').length }
        : null
    return {
      trial: r.trial,
      session: r.session,
      fixed: fixed ?? null,
      fixture: r.fixture,
      commands: r.commands,
      observed: sha(
        JSON.stringify(r.observations.map(({ revision, value, active }) => [revision, value, active])),
      ),
      browser: r.browser,
      movement: r.movement,
      inputHash: r.inputHash,
      trainingPatch: median(
        samples.filter((s) => !s.warm && s.method === 'patch').map((s) => s.totalMs),
      ),
      trainingReplace: median(
        samples.filter((s) => !s.warm && s.method === 'replace').map((s) => s.totalMs),
      ),
      build: r.setup.buildMs,
      training: r.setup.trainingMs,
      workMs: r.observations.reduce((total, row) => total + row.totalMs, 0),
      normal: stats(normal),
      off: stats(events.filter((_, i) => !(i % 2))),
      on: stats(events.filter((_, i) => i % 2)),
      peak: Math.max(...r.observations.map((x) => x.peak)),
      worst,
      host95: result.overall.hostDrawMs!.p95,
      gpu95: result.overall.gpuMs?.p95 ?? null,
      missing: result.gpuMissing,
      display: result.display.status,
    }
  })
  const middle = (name: 'normal' | 'off' | 'on') =>
    runs.every((r) => !!r[name]) ? median(runs.map((r) => r[name]!.p50)) : null
  return { api, host, course, normal: middle('normal'), off: middle('off'), on: middle('on'), runs }
})
assert.equal(versions.size, 1)
raw.save(out)
console.log(JSON.stringify(summaries, null, 2))
