// Recount every 04 process from its raw sample arrays. No benchmark or report code is imported.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2]
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const published = (name) => json(new URL('./measurements/' + name + '.json', import.meta.url))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const changes = published('changes')
const target = published('target')
const primary = 'realtime.allocate3'
const guards = ['cpu.onlineAndDraw', 'budget.budget1']
const counts = { realtime: 160, cpu: 160, budget: 1600, deadline: 1600 }
const tape = { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 }
const env = {
  node: 'v24.18.0',
  os: 'darwin',
  arch: 'arm64',
  release: '25.2.0',
  cpu: 'Apple M1 Max',
  bytes: 2 ** 35,
}
const modes = Object.keys(counts)
const groups = ['control', 'candidate1', 'candidate2', 'candidate3']
const metrics = {
  realtime: [
    'allocate3',
    'drain3',
    'allocate3Reverse',
    'drain3Reverse',
    'allocate4',
    'drain4',
    'allocate4Reverse',
    'drain4Reverse',
  ],
  cpu: [
    'deadline4096',
    'batch',
    'budget1',
    'open2',
    'first',
    'draw',
    'online',
    'onlineAndDraw',
    'operation60',
    'publish60',
    'online0',
    'online1',
    'online2',
    'online3',
    'online4',
    'online5',
  ],
  budget: ['budget1'],
  deadline: ['deadline4096'],
}
const same = (a, b) => assert(Number.isFinite(a) && Math.abs(a - b) < 1e-9, [a, b].join(' != '))
const numeric = (a, b) => a - b
const median = (values) => {
  const xs = values.toSorted(numeric)
  return (xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2
}
const range = (xs) => ({ min: Math.min(...xs), median: median(xs), max: Math.max(...xs) })
const frames = Array.from({ length: 61 }, (_, n) => Math.floor((50000 * n + 1) / 3))
const delta = frames.slice(1).map((at, i) => (at - frames[i]) / 1e6)
function quantiles(xs, n) {
  assert.equal(xs.length, n)
  assert(xs.every((x) => Number.isFinite(x) && x >= 0))
  const ordered = xs.toSorted(numeric)
  const at = (percent) => ordered[Math.floor((percent * n - 1) / 100)]
  return { n, p50: at(50), p95: at(95), p99: at(99) }
}

function checkOnline(samples) {
  for (let i = 0; i < counts.cpu; i++) {
    let progress = 0
    for (let step = 0; step < 6; step++) progress += samples['online' + step][i]
    const draws = samples.draw.slice(i * 5, i * 5 + 5).reduce((a, b) => a + b)
    same(samples.online[i], progress)
    same(samples.onlineAndDraw[i], progress + samples.first[i] + draws)
  }
}

function compare(rows, recorded) {
  assert.equal(recorded.rows.length, 8)
  const wins = rows.filter(({ A, B }) => B.p50 < A.p50).length
  const slow = rows.filter(({ A, B }) => 10 * B.p95 > 11 * A.p95).map((r) => r.pair)
  const gains = rows.map(({ A, B }) => 100 * (1 - B.p50 / A.p50))
  const gain = median(gains)
  const guard = gain >= -5 && slow.length <= 1
  const pass = gain >= 5 && wins >= 7 && slow.length <= 1
  same(recorded.gain, gain)
  assert.deepEqual(
    [recorded.wins, recorded.slow, recorded.guard, recorded.primary],
    [wins, slow, guard, pass],
  )
  assert.deepEqual(
    recorded.losses,
    rows.filter(({ A, B }) => B.p50 >= A.p50).map((r) => r.pair),
  )
  for (const side of ['A', 'B'])
    for (const key of ['p50', 'p95', 'p99'])
      assert.deepEqual(recorded[side][key], range(rows.map((row) => row[side][key])))
  for (const [i, { pair, A, B }] of rows.entries()) {
    const r = recorded.rows[i]
    assert.deepEqual([r.pair, r.A, r.B], [pair, A, B])
    same(r.gain, gains[i])
    same(r.tail, 100 * (B.p95 / A.p95 - 1))
  }
  return { gain, wins, slow, pass, guard }
}

const invariant = published('control').invariants
assert.deepEqual(invariant.environment, env)
assert.deepEqual([target.base, target.primary, target.guards], [changes.base, primary, guards])
assert.deepEqual(target.limits, {
  candidates: 3,
  gain: 5,
  wins: 7,
  tailPercent: 10,
  maxSlow: 1,
  minGuard: -5,
})
for (const [file, [, expected]] of Object.entries(changes.candidates.candidate3.files))
  assert.equal(hash(readFileSync(file)), expected)
let lastTime = 0
let samples = 0
const summaries = {}
for (const name of groups) {
  const directory = join(root, name)
  const report = published(name)
  const plan = json(join(directory, 'plan.json'))
  const tree = { A: changes.base, B: name === 'control' ? changes.base : changes.candidates[name].tree }
  const metric = name === 'control' ? null : primary
  assert.deepEqual(report.invariants, invariant)
  assert.deepEqual(
    [plan.trees, report.trees, plan.metric, report.primary, report.guards],
    [tree, tree, metric, metric, guards],
  )
  assert.deepEqual(
    [plan.node, plan.processor, plan.cores, plan.loadLimit, plan.counts],
    [env.node, env.cpu, 10, 7.5, counts],
  )
  assert.equal(plan.harness, 'c797c42a0671c7507ff5f72e142be8136029840859ddc482fdc07d58a580e6f3')
  const journal = readFileSync(join(directory, 'runs.jsonl'), 'utf8')
  assert.equal(hash(journal), report.journal)
  const runs = journal
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(runs.length, 64)
  if (!metric) {
    assert.equal(target.controlJournal, report.journal)
    assert(Date.parse(report.end) < Date.parse(target.time))
  } else assert(Date.parse(report.start) > Date.parse(target.time))
  assert.deepEqual([report.start, report.end], [runs[0].before.time, runs.at(-1).after.time])
  assert.deepEqual(report.load, range(runs.map((r) => r.before.load[0])))
  const results = {}
  for (const [index, run] of runs.entries()) {
    const mode = modes[Math.floor(index / 16)]
    const pair = 1 + Math.floor((index % 16) / 2)
    const side = 'ABBA'[index % 4]
    const file = [mode, pair, side].join('-') + '.json'
    assert.deepEqual([run.mode, run.pair, run.side, run.file], [mode, pair, side, file])
    assert(run.before.load[0] >= 0 && run.before.load[0] <= 7.5)
    assert(
      Date.parse(run.before.time) >= lastTime &&
        Date.parse(run.after.time) > Date.parse(run.before.time),
    )
    lastTime = Date.parse(run.after.time)
    const bytes = readFileSync(join(directory, file))
    assert.equal(hash(bytes), run.sha256)
    const raw = JSON.parse(bytes)
    assert.deepEqual(
      [raw.kind, raw.env, raw.tape, raw.count, raw.warmup],
      [mode, env, tape, counts[mode], counts[mode] === 160 ? 30 : 120],
    )
    if (mode === 'realtime')
      assert.deepEqual([raw.deltas, raw.until, raw.commits], [delta, 1e6, invariant.commits])
    else {
      assert.deepEqual(raw.frames, [0, 125000, 140000, 160000, 175000, 500000])
      assert.equal(hash(JSON.stringify(raw.retention)), invariant.retention)
      assert.equal(hash(JSON.stringify(raw.last)), invariant.finalState)
      assert.deepEqual(raw.fixture, mode === 'cpu' ? invariant.display : null)
      if (mode === 'cpu') checkOnline(raw.samples)
    }
    assert.deepEqual(Object.keys(raw.samples).sort(), metrics[mode].toSorted())
    for (const key of metrics[mode]) {
      const count = counts[mode] * (key === 'draw' ? 5 : 1)
      const q = quantiles(raw.samples[key], count)
      assert.deepEqual(raw.summary[key], q)
      const rows = (results[mode + '.' + key] ??= Array.from({ length: 8 }, (_, i) => ({ pair: i + 1 })))
      rows[pair - 1][side] = q
      samples += count
    }
    if (name === 'candidate3' && file === 'cpu-1-B.json') {
      // Bypass the byte checksum so the two independent statistical checks must reject the changes.
      const altered = structuredClone(raw.samples)
      altered.onlineAndDraw[3] += 1
      assert.throws(() => checkOnline(altered), assert.AssertionError)
      const cold = [...raw.cold.onlineAndDraw, ...raw.samples.onlineAndDraw]
      assert.throws(() => quantiles(cold, counts.cpu), assert.AssertionError)
    }
  }
  assert.deepEqual(Object.keys(report.results).sort(), Object.keys(results).sort())
  const checked = Object.fromEntries(
    Object.entries(results).map(([key, rows]) => [key, compare(rows, report.results[key])]),
  )
  const passed = metric && checked[metric].pass && guards.every((key) => checked[key].guard)
  assert.equal(report.timingPass, passed)
  if (name === 'candidate3') {
    const bad = structuredClone(report.results[primary])
    bad.rows[0].B.p95 = bad.rows[0].B.p50
    assert.throws(() => compare(results[primary], bad), assert.AssertionError)
  }
  summaries[name] = {
    passed,
    metrics: Object.fromEntries(
      [primary, ...guards, 'deadline.deadline4096'].map((k) => [k, checked[k]]),
    ),
  }
}
console.log(
  JSON.stringify(
    {
      runs: groups.length * 64,
      samples,
      summaries,
      negatives: ['wrong sum', 'cold sample', 'p50 as p95'],
    },
    null,
    2,
  ),
)
