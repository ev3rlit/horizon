// Offline only. Derive each decision from raw samples, including losing and high-tail pairs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const counts = { realtime: 160, cpu: 160, budget: 1600, deadline: 1600 }
const keys = {
  realtime: ['3', '3Reverse', '4', '4Reverse'].flatMap((n) => ['allocate' + n, 'drain' + n]),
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
    ...Array.from({ length: 6 }, (_, i) => 'online' + i),
  ],
  budget: ['budget1'],
  deadline: ['deadline4096'],
}
const tape = { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 }
const sha = (data) => createHash('sha256').update(data).digest('hex')
const sorted = (xs) => [...xs].sort((a, b) => a - b)
const median = (xs) => {
  const list = sorted(xs)
  return (list[Math.floor((list.length - 1) / 2)] + list[Math.floor(list.length / 2)]) / 2
}
const spread = (xs) => ({ min: Math.min(...xs), median: median(xs), max: Math.max(...xs) })
function quantiles(xs, n) {
  assert.equal(xs.length, n)
  assert(xs.every((v) => Number.isFinite(v) && v >= 0))
  const ys = sorted(xs)
  const q = (p) => ys[Math.ceil((p * n) / 100) - 1]
  return { n, p50: q(50), p95: q(95), p99: q(99) }
}

function inspect(raw, mode, remember) {
  assert.equal(raw.kind, mode)
  assert.equal(raw.warmup, counts[mode] === 160 ? 30 : 120)
  assert.equal(raw.count, counts[mode])
  assert.deepEqual(raw.tape, tape)
  assert.equal(raw.memory.forcedGC, true)
  remember('environment', raw.env)
  if (mode === 'realtime') {
    assert.equal(raw.until, 1e6)
    assert.deepEqual(
      raw.deltas,
      Array.from(
        { length: 60 },
        (_, i) => (Math.round(((i + 1) * 1e6) / 60) - Math.round((i * 1e6) / 60)) / 1e6,
      ),
    )
    assert.match(raw.commits, /^[0-9a-f]{64}$/)
    remember('commits', raw.commits)
  } else {
    assert.deepEqual(raw.frames, [0, 125000, 140000, 160000, 175000, 500000])
    assert.equal(raw.retention.history.length, 60)
    assert.equal(raw.last.tick, 60)
    assert.equal(raw.last.at, tape.final)
    remember('retention', sha(JSON.stringify(raw.retention)))
    remember('finalState', sha(JSON.stringify(raw.last)))
    if (mode === 'cpu') {
      assert.deepEqual(raw.fixture.completed, [1, 1, 1, 1, 5, 5])
      assert.deepEqual(raw.fixture.parts, [0, 1, 2, 3, 0, 1])
      assert.equal(raw.fixture.evaluations, 61)
      remember('display', raw.fixture)
    }
  }
  const result = {}
  for (const obj of [raw.samples, raw.cold, raw.summary])
    assert.deepEqual(Object.keys(obj).sort(), [...keys[mode]].sort())
  for (const name of keys[mode]) {
    const perPass = name === 'draw' ? 5 : 1
    quantiles(raw.cold[name], perPass)
    const q = quantiles(raw.samples[name], raw.count * perPass)
    assert.deepEqual(raw.summary[name], q)
    result[mode + '.' + name] = q
  }
  if (mode === 'cpu') {
    const s = raw.samples
    for (let i = 0; i < raw.count; i++) {
      let elapsed = 0,
        draw = s.first[i]
      for (let j = 0; j < 6; j++) elapsed += s['online' + j][i]
      for (let j = 0; j < 5; j++) draw += s.draw[i * 5 + j]
      assert.equal(s.online[i], elapsed)
      assert.equal(s.onlineAndDraw[i], elapsed + draw)
    }
  }
  return result
}

export function compare(pairs) {
  assert.equal(pairs.length, 8)
  const summary = (side) =>
    Object.fromEntries(['p50', 'p95', 'p99'].map((p) => [p, spread(pairs.map((pair) => pair[side][p]))]))
  const rows = pairs.map(({ A, B }, i) => {
    assert(A.p50 > 0 && A.p95 > 0)
    return {
      pair: i + 1,
      A,
      B,
      gain: (100 * (A.p50 - B.p50)) / A.p50,
      tail: (100 * (B.p95 - A.p95)) / A.p95,
    }
  })
  const gain = median(rows.map((row) => row.gain))
  const losses = rows.filter(({ A, B }) => B.p50 >= A.p50).map((r) => r.pair)
  const slow = rows.filter(({ A, B }) => B.p95 > 1.1 * A.p95).map((r) => r.pair)
  const wins = 8 - losses.length
  return {
    A: summary('A'),
    B: summary('B'),
    gain,
    wins,
    losses,
    slow,
    primary: gain >= 5 && wins >= 7 && slow.length <= 1,
    guard: gain >= -5 && slow.length <= 1,
    rows,
  }
}

export function audit(root) {
  const plan = JSON.parse(readFileSync(join(root, 'plan.json')))
  assert.deepEqual(plan.counts, counts)
  assert.equal(plan.cores, 10)
  assert.equal(plan.loadLimit, 7.5)
  assert.equal(plan.tsconfig, 'examples/rendering/tsconfig.joint.json')
  assert.equal(plan.harness, sha(readFileSync(new URL('paired-v2.mjs', import.meta.url))))
  if (!plan.metric) assert.equal(plan.trees.A, plan.trees.B)
  else assert.notEqual(plan.trees.A, plan.trees.B)
  const bytes = readFileSync(join(root, 'runs.jsonl'))
  const runs = bytes
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(runs.length, 64)
  let index = 0,
    last = 0
  const metrics = {},
    invariants = {}
  const remember = (key, value) => {
    invariants[key] ??= value
    assert.deepEqual(invariants[key], value)
  }
  for (const mode of Object.keys(counts)) {
    for (let pair = 1; pair <= 8; pair++) {
      for (const side of pair % 2 ? 'AB' : 'BA') {
        const row = runs[index++]
        const file = [mode, pair, side].join('-') + '.json'
        assert.deepEqual([row.mode, row.pair, row.side, row.file], [mode, pair, side, file])
        assert(row.before.load[0] >= 0 && row.before.load[0] <= 7.5, file + ' load')
        assert(
          Date.parse(row.before.time) >= last &&
            Date.parse(row.after.time) >= Date.parse(row.before.time),
        )
        last = Date.parse(row.after.time)
        const contents = readFileSync(join(root, file))
        assert.equal(sha(contents), row.sha256)
        const raw = JSON.parse(contents)
        assert.equal(raw.env.node, plan.node)
        assert.equal(raw.env.cpu, plan.processor)
        const q = inspect(raw, mode, remember)
        for (const [metric, value] of Object.entries(q)) {
          const list = (metrics[metric] ??= [])
          ;(list[pair - 1] ??= {})[side] = value
        }
      }
    }
  }
  const results = Object.fromEntries(Object.entries(metrics).map(([k, pairs]) => [k, compare(pairs)]))
  const guards = ['cpu.onlineAndDraw', 'budget.budget1']
  return {
    journal: sha(bytes),
    trees: plan.trees,
    invariants,
    start: runs[0].before.time,
    end: runs.at(-1).after.time,
    load: spread(runs.map((r) => r.before.load[0])),
    primary: plan.metric,
    guards,
    timingPass: plan.metric
      ? results[plan.metric].primary && guards.every((k) => results[k].guard)
      : null,
    results,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(audit(process.argv[2]), null, 2))
