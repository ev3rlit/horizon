/** Compare the same two owned publications, including materialization,
 * residency and the first observation. A new tree cannot take over existing views. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { archive, checkGroup, passes } from './archive'
import { sha } from '../radiance-continuous-ledger'
import { median } from './measure'

const [folder, out] = process.argv.slice(2)
const file = (i: number) => 'choice-' + i + '.json'
const records = archive(folder, passes.map(file))
type Route = 'patch' | 'replace' | 'rebuild' | 'auto'
type Draw = {
  tick: number
  method: Route
  selected: Route
  value: number
  active: number
  editMs: number
  prepareMs: number
  readMs: number
  totalMs: number
  error: number
  bound: number
  work?: { changed: number; revision: number; stagedBytes: number }
  pages: { revision: number; incoming: number; peak: number }
}
type Cost = { count: number; affected: number; patchMs: number; replaceMs: number; profile: string }
type Run = {
  trial: number
  session: string
  inputHash: string
  input: object
  cpu: string
  version: string
  sources: string
  tool: string
  cases: {
    affected: number
    reference: { flux: number; active: number; irradiance: number }[]
    runs: Draw[]
    train: Draw[]
    costs: { sample: Cost; profile: string; stageBytes: number }[]
    plans: { microseconds: number[] }[]
  }[]
}
const dir = 'docs/features/virtualized-radiance/04/'
const before: { mixed: { affected: number; tick: number; patch: number; replace: number }[] } =
  JSON.parse(readFileSync(dir + 'cpu.json', 'utf8'))
const sessions: Run[] = passes.map((i) => JSON.parse(records.get(file(i))))
checkGroup(sessions)
const old = JSON.parse(
  gunzipSync(readFileSync(dir + 'cpu.json.gz'), { maxOutputLength: 128 * 1024 ** 2 }).toString(),
) as { name: string; text: string; hash: string }[]
for (const [i, run] of sessions.entries()) {
  const original = old.find((x) => x.name === 'motion-' + (i + 1) + '.json')!
  assert.equal(original.hash, sha(original.text))
  const previous: Run = JSON.parse(original.text)
  assert.equal(run.trial, i + 1)
  assert.equal(run.inputHash, sha(JSON.stringify(run.input)))
  for (const k of ['cpu', 'version', 'inputHash'] as const) assert.equal(run[k], previous[k])
  for (const k of ['sources', 'tool', 'cpu', 'version', 'inputHash'] as const)
    assert.equal(run[k], sessions[0][k])
  assert.deepEqual(
    run.cases.map((x) => x.affected),
    previous.cases.map((x) => x.affected),
  )
  assert.deepEqual(
    run.cases.map((x) => x.reference),
    previous.cases.map((x) => x.reference),
  )
}
const reports = before.mixed.map(({ affected, tick, patch: prior, replace: priorReplacement }) => {
  const index = Number(tick === 480)
  const times = sessions.map((r) => {
    const c = r.cases.find((x) => x.affected === affected)!
    const { profile, stageBytes, sample } = c.costs[index]
    const ref = c.reference[index]
    assert(sample.count === 110000 && sample.affected === affected && sample.profile === profile)
    const calibration = (mode: Route) => {
      const values = c.train.filter((x) => x.tick === tick && x.method === mode)
      assert.equal(values.length, 6)
      return median(values.map((x) => x.totalMs))
    }
    const patchMs = calibration('patch'),
      replaceMs = calibration('replace')
    assert.equal(sample.patchMs, patchMs)
    assert.equal(sample.replaceMs, replaceMs)
    const selected = patchMs <= replaceMs ? 'patch' : 'replace'
    const rows = c.runs.filter((x) => x.tick === tick)
    const orders = new Set<string>()
    for (let i = 0; i < rows.length; i += 4) {
      const sequence = rows.slice(i, i + 4).map((x) => x.method)
      assert.equal(new Set(sequence).size, 4)
      orders.add(sequence.join(','))
    }
    assert.equal(orders.size, 24)
    for (const x of rows) {
      assert.equal(x.selected, x.method === 'auto' ? selected : x.method)
      assert.equal(x.active, ref.active)
      assert(x.bound <= 0.001 && x.error <= x.bound + 1e-9)
      assert(Math.abs(x.value - ref.flux) <= 1e-9 * Math.max(1, Math.abs(ref.flux)))
      assert(x.pages.peak <= 8 * 1024 * 1024)
      assert(Math.abs(x.totalMs - x.editMs - x.readMs - x.prepareMs) < 1e-8)
      if (x.selected !== 'rebuild') {
        assert(x.work && x.work.revision === x.pages.revision)
        assert.equal(x.work.changed, x.selected === 'patch' ? affected : 110000)
        assert(x.work.stagedBytes <= stageBytes)
      }
    }
    const byMethod = (method: Route) => {
      const values = rows.filter((x) => x.method === method)
      assert.equal(values.length, 24)
      return median(values.map((x) => x.totalMs))
    }
    const auto = byMethod('auto'),
      patch = byMethod('patch'),
      replace = byMethod('replace')
    assert.equal(c.plans[index].microseconds.length, 51)
    return {
      trial: r.trial,
      selected,
      patchMs,
      replaceMs,
      patch,
      replace,
      auto,
      rebuild: byMethod('rebuild'),
      ratio: auto / Math.min(patch, replace),
      planUs: median(c.plans[index].microseconds),
      maxError: Math.max(...rows.map((x) => x.error)),
    }
  })
  const patch = median(times.map((r) => r.patch)),
    replace = median(times.map((r) => r.replace)),
    auto = median(times.map((r) => r.auto))
  const ratio = auto / Math.min(patch, replace)
  return {
    affected,
    tick,
    prior,
    priorReplacement,
    patch,
    replace,
    auto,
    ratio,
    met: ratio <= 1.1,
    planUs: median(times.map((x) => x.planUs)),
    times,
  }
})
assert.equal(reports.length, 8)
records.save(out)
console.log(
  JSON.stringify({ inputHash: sessions[0].inputHash, sources: sessions[0].sources, reports }, null, 2),
)
