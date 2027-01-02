/** Replay the moving fixtures, one-page cache and the three original 03 controls. */
import assert from 'node:assert/strict'
import { archive, checkGroup, passes, sizes } from './archive'
import { median } from './measure'
import { sha } from '../radiance-continuous-ledger'

const [folder, output] = process.argv.slice(2)
const scale = sizes.filter((n) => n !== 110000)
const files = passes.flatMap((i) => [
  ...['radiance-policy', 'scale-radiance', 'radiance-motion'].map((s) => s + '-' + i + '.jsonl'),
  'cache-' + i + '.json',
  'motion-' + i + '.json',
  ...scale.map((n) => 'travel-' + n + '-' + i + '.json'),
])
const data = archive(folder, files)
type Metadata = {
  trial: number
  session: string
  input: object
  inputHash: string
  tool: string
  sources: string
  cpu: string
}
function series<T>(key: string) {
  const runs: (Metadata & T)[] = passes.map((i) => JSON.parse(data.get(key + '-' + i + '.json')))
  checkGroup(runs)
  for (const [i, r] of runs.entries()) {
    assert.equal(r.trial, i + 1)
    assert.equal(r.inputHash, sha(JSON.stringify(r.input)))
    for (const k of ['inputHash', 'tool', 'sources', 'cpu'] as const) assert.equal(r[k], runs[0][k])
  }
  return runs
}
type Cache = {
  stats: { hits: number; misses: number; peak: number; evictions: number; pages: number; pinned: number }
  entryBytes: number
  rows: { loads: number; openMs: number; value: number; which: number }[]
  samples: { step: number; usage: { heapUsed: number; arrayBuffers: number } }[]
}
const cache = series<Cache>('cache').map((c) => {
  assert(
    c.stats.hits === 24 &&
      c.stats.misses === 24 &&
      c.stats.peak === c.entryBytes &&
      c.stats.pages === 1 &&
      c.stats.pinned === 0 &&
      c.stats.evictions === 23,
  )
  assert.equal(c.rows.length, 48)
  for (const [i, r] of c.rows.entries()) {
    assert.equal(r.loads, 1 - (i % 2))
    assert.equal(r.value + r.which, c.rows[0].value + c.rows[0].which)
  }
  const ms = (loads: number) => median(c.rows.filter((x) => x.loads === loads).map((x) => x.openMs))
  return {
    trial: c.trial,
    hitRate: c.stats.hits / (c.stats.hits + c.stats.misses),
    hitMs: ms(0),
    missMs: ms(1),
    evictionCount: c.stats.evictions,
    payload: c.entryBytes,
    bufferDelta: c.samples.at(-1)!.usage.arrayBuffers - c.samples[0].usage.arrayBuffers,
  }
})
type Movement = {
  method: string
  tick: number
  value: number
  active: number
  error: number
  bound: number
  totalMs: number
  editMs: number
  readMs: number
  prepareMs: number
}
type Control = {
  cases: {
    affected: number
    reference: { flux: number; active: number }[]
    runs: Movement[]
    train: Movement[]
    profile: { tick: number; affected: number; count: number; patchMs: number; replaceMs: number }[]
  }[]
}
const motion = series<Control>('motion')
const mixed = [10000, 11000, 55000, 110000].flatMap((affected) =>
  [420, 480].map((tick, j) => {
    const sessions = motion.map((r) => {
      const c = r.cases.find((x) => x.affected === affected)!
      const rows = c.runs.filter((v) => v.tick === tick)
      const ref = c.reference[j]
      const p = c.profile[j]
      assert(p.count === 110000 && p.affected === affected && p.tick === tick)
      for (const method of ['patch', 'replace'] as const) {
        const train = c.train.filter((v) => v.tick === tick && v.method === method)
        assert.equal(train.length, 6)
        assert.equal(median(train.map((v) => v.totalMs)), method === 'patch' ? p.patchMs : p.replaceMs)
      }
      for (const v of rows) {
        assert(Math.abs(v.totalMs - v.editMs - v.prepareMs - v.readMs) < 1e-8)
        assert(v.active === ref.active && v.bound <= 0.001 && v.error <= v.bound + 1e-9)
        assert(Math.abs(v.value - ref.flux) <= 1e-9 * Math.max(1, Math.abs(ref.flux)))
      }
      const ms = (method: string) => {
        const values = rows.filter((v) => v.method === method)
        assert.equal(values.length, 6)
        return median(values.map((v) => v.totalMs))
      }
      return {
        patch: ms('patch'),
        replace: ms('replace'),
        rebuild: ms('rebuild'),
        error: Math.max(...rows.map((v) => v.error)),
      }
    })
    return {
      affected,
      tick,
      patch: median(sessions.map((r) => r.patch)),
      replace: median(sessions.map((r) => r.replace)),
      rebuild: median(sessions.map((r) => r.rebuild)),
      sessions,
    }
  }),
)
type Travel = {
  history: {
    copy: { value: { incoming: number; peak: number } }
    update: { value: { changed: number } }
    cut: { value: { value: number; status: string } }
    expected: number
  }[]
  selected: { value: { mode: string; skipped: number; evaluated: number } }
  calibration: { mode: string; ms: number }[]
  verify: { mode: string; ms: number; value: number }[]
}
const travel = scale.map((n) => {
  const runs = series<Travel>('travel-' + n).map((r) => {
    const copies = r.history.map((x) => x.copy.value.incoming)
    assert(
      copies.length === 5 &&
        copies[0] > 0 &&
        copies[1] === 0 &&
        copies[2] > 0 &&
        copies[3] > 0 &&
        copies[4] === 0,
    )
    assert.deepEqual(
      r.history.map((x) => x.update.value.changed),
      [0, 0, n / 100, n / 100, 0],
    )
    for (const x of r.history) assert(x.cut.value.status === 'ready' && x.cut.value.value === x.expected)
    assert.equal(r.selected.value.skipped, 0)
    assert.equal(r.selected.value.evaluated, n)
    const selected = r.selected.value.mode
    assert(
      r.calibration.find((v) => v.mode === selected)!.ms === Math.min(...r.calibration.map((v) => v.ms)),
    )
    const ms = (name: string) => r.verify.find((x) => x.mode === name)!.ms
    assert.equal(r.verify[0].value, r.verify[1].value)
    return {
      trial: r.trial,
      copies,
      peak: Math.max(...r.history.map((x) => x.copy.value.peak)),
      selected,
      tree: ms('tree'),
      full: ms('full'),
    }
  })
  return { count: n, runs, tree: median(runs.map((r) => r.tree)), full: median(runs.map((r) => r.full)) }
})
const original = passes.map((i) => {
  const raw = data
    .get('radiance-motion-' + i + '.jsonl')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const control = JSON.parse(data.get('scale-radiance-' + i + '.jsonl'))
  const policy = JSON.parse(data.get('radiance-policy-' + i + '.jsonl'))
  assert.equal(raw.length, 11)
  const { frames, seed } = raw[0].data
  assert.equal(seed, 703)
  assert.equal(frames[6].localResult, 0)
  assert.equal(frames[7].localResult, frames[9].localResult)
  assert.equal(frames[8].active, 0)
  assert.equal(frames[8].fluxPerSr, 0)
  assert.equal(policy.seed, 703)
  assert.equal(control.count, 131072)
  for (const axis of ['density', 'extent']) {
    const ladder = raw.slice(1).filter((x) => x.axis === axis)
    assert.deepEqual(
      ladder.map((x) => x.count),
      scale,
    )
    for (const x of ladder) {
      if (x.preflight.reason) continue
      assert.deepEqual(
        x.targets.map((t: { fraction: number }) => t.fraction),
        [0.01, 0.1, 0.5],
      )
      for (const t of x.targets) assert.equal(t.evaluated + t.skipped, x.count)
    }
  }
  for (const r of control.rows) {
    assert.equal(r.stages[0].evaluated + r.stages[0].skipped, 131072)
    assert.equal(r.stages[0].error, 0)
  }
  return {
    trial: i,
    cold: policy.cold,
    warm: policy.warm,
    perEdit: control.results,
    alternating: control.alternating,
    ladder: raw.slice(1).map((r) => ({
      count: r.count,
      axis: r.axis,
      reason: r.preflight.reason,
      required: r.preflight.required,
      buildMs: r.buildMs,
      fullMs: r.fullMs,
      evaluated: r.targets?.[1].evaluated,
      skipped: r.targets?.[1].skipped,
    })),
    off: frames[8].editMs,
    on: frames[9].editMs,
  }
})
data.save(output)
console.log(JSON.stringify({ cache, mixed, travel, original }, null, 2))
