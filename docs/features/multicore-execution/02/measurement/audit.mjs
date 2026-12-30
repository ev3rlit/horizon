// Rebuild design tables exclusively from the frozen 04 archive, never from
// newly timed trials. No collection code or engine is loaded.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { plan, budget, design, clockGuard } from './model.mjs'

const mode = process.argv[2] ?? '--check'
assert(['--write', '--check'].includes(mode))
const base = import.meta.dirname
const archive = join(base, '../../04')
const read = (path) => readFileSync(join(archive, path))
const sha = (b) => createHash('sha256').update(b).digest('hex')
const rows = (path) => read(path).toString().trimEnd().split('\n')
for (const [path, hash] of Object.entries(plan.pinned)) assert.equal(sha(read(path)), hash, path)
const hashes = new Map()
for (const [prefix, path] of [
  ['', 'tables/observations.sha256'],
  ['followup/', 'tables/receipts.sha256'],
]) {
  for (const row of rows(prefix + path)) {
    const [hash, file] = row.split('  ')
    hashes.set(prefix + file, hash)
  }
}
function raw(path) {
  const bytes = read(path)
  assert.equal(sha(bytes), hashes.get(path), path)
  return gunzipSync(bytes).toString()
}
function table(path) {
  const [keys, ...lines] = rows(path).map((s) => s.split('\t'))
  return lines.map((values) => Object.fromEntries(keys.map((key, i) => [key, values[i]])))
}
function emit(name, data) {
  const keys = [...new Set(data.flatMap((r) => Object.keys(r)))]
  const fmt = (x) => (x === undefined ? '-' : typeof x === 'number' ? Number(x.toFixed(9)) : x)
  const body = [keys, ...data.map((r) => keys.map((k) => fmt(r[k])))]
    .map((c) => c.join('\t') + '\n')
    .join('')
  const dest = join(base, name + '.tsv')
  if (mode === '--write') writeFileSync(dest, body)
  assert.equal(readFileSync(dest, 'utf8'), body, name)
  console.log(name, data.length)
}
const { limits, statistics: s, environment: env } = plan
const sizes = Array.from({ length: 32 }, (_, i) => design(i + 1))
const chosen = sizes.find((row) => row.both >= s.minJointPower)
assert.equal(chosen.n, s.comparisonPerOrder)
assert.equal(chosen.k, s.allowedOutside)
emit('sizes', sizes)
const ledger = table('followup/tables/ledger.tsv')
const historical = table('tables/decisions.tsv')
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const key = (c) => c.host + '/' + c.id
assert.equal(historical.length, 138)
assert.deepEqual(
  historical
    .filter((x) => ['miss', 'unresolved'].includes(x.status))
    .map((x) => x.host + '/' + x.case)
    .sort(),
  plan.conditions.map(key).sort(),
)
assert.deepEqual(ledger.map(key).sort(), plan.conditions.map(key).sort())
assert.equal(
  sum(historical.map((r) => Number(r.pairs_used))) + sum(ledger.map((r) => Number(r.added))),
  limits.historical,
)
const median = (xs) => xs.toSorted((a, b) => a - b)[2]
// A counterexample to pooling ticks. The arithmetic median for two BA
// observations is descriptive only, never an acceptance statistic.
const replay = []
function historicalPairing(doc, stage) {
  const percentile = (xs) => xs.toSorted((a, b) => a - b)[Math.ceil(0.95 * xs.length) - 1]
  const ratios = doc.pairs.map((p) => percentile(p.B.elapsed) / percentile(p.A.elapsed))
  const all = (side) => doc.pairs.flatMap((p) => p[side].elapsed)
  assert.deepEqual(
    doc.pairs.map((p) => p.order),
    ['AB', 'BA', 'AB', 'BA', 'AB'],
  )
  const ab = [ratios[0], ratios[2], ratios[4]].sort((a, b) => a - b)[1]
  const pooled = percentile(all('B')) / percentile(all('A'))
  replay.push({
    id: doc.cfg.id,
    stage,
    paired: median(ratios),
    pooled,
    AB: ab,
    BA: (ratios[1] + ratios[3]) / 2,
    flips_under_pooling: stage === 'AA' ? '-' : Number(median(ratios) <= 1.05 !== pooled <= 1.05),
  })
}
const caps = plan.conditions.map((c) => {
  const row = ledger.find((x) => key(c) === key(x))
  const earlier = historical.find((x) => x.host === c.host && x.case === c.id)
  assert.equal(earlier.evidence_build, row.stage)
  assert.equal(row.current, earlier.status)
  assert.equal(+row.total, +earlier.pairs_used + Number(row.added))
  const doc = JSON.parse(raw('data/' + row.stage + '/' + key(c) + '.json.gz'))
  assert(doc.complete && doc.pairs.length === 5 && doc.cfg.id === c.id)
  if (c.host === 'node' && c.metric === 'p95') historicalPairing(doc, row.stage)
  const reference = doc.pairs[0]
  // Setup and pair costs are historical wall times, not acceptance times.
  const setupMs = Date.parse(reference.point.at) - Date.parse(doc.meta.started.at)
  const pairMs = median(doc.pairs.map((p) => Date.parse(p.stopped.at) - Date.parse(p.point.at)))
  assert(setupMs >= 0 && pairMs > 0)
  const cap = budget(c, +row.total)
  const overheadMs = 1000 * env.windowSeconds * env.consecutive + 2 * env.minArmWindowMs
  return {
    host: c.host,
    id: c.id,
    reference: row.stage,
    metric: c.metric,
    ...cap,
    samples: cap.added * 2 * doc.cfg.count,
    setup_ms: setupMs,
    pair_ms: pairMs,
    example_s: (cap.added * (setupMs + pairMs + overheadMs)) / 1000,
  }
})
assert.equal(sum(caps.map((r) => r.added)), limits.maxNew)
assert.equal(limits.historical + limits.maxNew, limits.maxCumulative)
for (const host of ['node', 'web']) {
  const part = caps.filter((r) => r.host === host)
  assert.equal(sum(part.map((r) => r.added)), limits[host].maxNew)
  const seconds = sum(part.map((r) => r.example_s))
  console.log(
    host,
    limits[host].maxNew,
    'pairs',
    sum(part.map((r) => r.samples)),
    'timed slots',
    'cost scenario seconds',
    seconds.toFixed(3),
  )
}
emit('limits', caps)
const oldWindows = raw('followup/windows.jsonl.gz').trim().split('\n').map(JSON.parse)
const arms = []
for (const c of plan.conditions.filter((c) => c.host === 'node' && c.metric === 'p95')) {
  const d = JSON.parse(raw('followup/data/P0_node_' + c.id + '.json.gz'))
  assert(d.complete && d.mode === 'AA' && d.pairs.length === 5)
  historicalPairing(d, 'AA')
  for (const p of d.pairs)
    for (const side of 'AB') {
      const { start: a, end: b, actual } = p.diagnostics.arms[side]
      assert.equal(actual, c.controls[0])
      const busy = b.ticks.busy - a.ticks.busy
      const total = busy + b.ticks.idle - a.ticks.idle
      const own = (b.userCPUTime + b.systemCPUTime - a.userCPUTime - a.systemCPUTime) / 1000
      const ms = b.ms - a.ms
      arms.push({
        pair: c.id + '/' + p.number,
        other: (busy - own) / total,
        // Counterfactual only. There were no post-arm samples in the original data.
        ifIdle: (busy - own) / (total + Math.max(0, env.minArmWindowMs - ms) * d.meta.cores),
        ms,
        drift: Math.abs(total / (ms * d.meta.cores) - 1),
      })
    }
}
assert.equal(arms.length, 40)
assert.equal(replay.length, 8)
assert.equal(replay.filter((x) => x.flips_under_pooling === 1).length, 3)
emit('replay', replay)
const environment = []
for (const other of [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4]) {
  const idle = 1 - other
  const quiet = oldWindows.filter(
    (w) =>
      w.ticks.length === 5 &&
      w.ticks.every((t) => t.idle >= idle) &&
      w.load[0] <= w.cores &&
      w.concurrent === 0,
  )
  const noisy = arms.filter((a) => a.other > other)
  environment.push({
    min_idle: idle,
    old_windows: oldWindows.length,
    quiet: quiet.length,
    max_other: other,
    old_arms: arms.length,
    above: noisy.length,
    pairs_above: new Set(noisy.map((a) => a.pair)).size,
    hidden_if_idle: noisy.filter((a) => a.ifIdle <= other).length,
  })
}
emit('environment', environment)
const clock = JSON.parse(raw('followup/data/clock.json.gz'))
assert(clock.secure && clock.isolated && clock.complete)
const ns = (xs) => xs.map((x) => Math.round(x * 1000))
const steps = ns(clock.consecutive),
  blank = ns(clock.empty)
assert.equal(clockGuard({ consecutive: steps, empty: blank }), null)
console.log(
  'Chrome',
  clock.meta.chrome,
  'minimum positive ns',
  Math.min(...steps.filter((x) => x > 0)),
  'withheld',
)
console.log(
  'old windows shorter than padded minimum',
  arms.filter((x) => x.ms < env.minArmWindowMs).length,
  'maximum capacity deviation',
  Math.max(...arms.map((x) => x.drift)).toFixed(6),
)
