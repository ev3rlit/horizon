// Reconstruct E5–E8 verdicts from both arms, without the measurement code or its summaries.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const dir = process.env.OUT ?? join(import.meta.dirname, 'measurements')
const quantile = (a, p = 0.5) => a.toSorted((x, y) => x - y)[Math.ceil(p * a.length) - 1]
const sum = (a) => a.reduce((s, x) => s + x, 0)
const stats = (a) => ({ p50: quantile(a), p95: quantile(a, 0.95), p99: quantile(a, 0.99), sum: sum(a) })
const median = (pairs, fn) => quantile(pairs.map(fn))
const format = (n) => n.toFixed(4)
const times = (xs, n) => {
  assert.equal(xs.length, n)
  assert.ok(xs.every((x) => Number.isSafeInteger(x) && x >= 0))
}
const matrix = [
  ...[8, 32].flatMap((n) => [1, 2, 4].map((count) => ['E5', n, count])),
  ...[4, 16, 32, 64].flatMap((n) => [1, 2].map((count) => ['E6', n, count])),
  ...[16, 32].map((n) => ['E7', n, 4]),
]

function verifyCases(c) {
  assert.deepEqual(c.order, ['hills', 'screen', 'view', 'rock', 'combine', 'author'])
  assert.deepEqual(c.delivered, ['rock', 'hills'])
  assert.deepEqual(c.committed, ['hills', 'rock', 'combine'])
  assert.deepEqual(c.failed, ['hills', 'rock'])
  assert.deepEqual(c.stop, ['hills'])
  assert.equal(c.conflict, 'execution.writeConflict')
  assert.equal(c.cancel, 'execution.closed')
  for (const key of ['wrong', 'stale', 'duplicate']) assert.equal(c[key], 'execution.staleCompletion')
  assert.deepEqual([c.attempt, c.effects, c.drops, c.pendingJobs], [2, 2, 1, 0])
  assert.deepEqual(c.dependent, {
    scope: { id: 'terrain0', generation: 1 },
    source: ['terrain', 'hills', 'value'],
    clock: 'author',
    at: 1_000_000,
    revision: 1,
  })
}

function verifyRun(r, test, count, arm) {
  const mixed = test === 'E7',
    split = test === 'E6'
  const workers = mixed || arm === 'b' ? count : 0
  times([r.setup, r.first], 2)
  times(r.elapsed, 100)
  assert.ok(r.elapsed.every((x) => x > 0))
  for (const k of ['terrain', 'world']) {
    times(r[k], mixed ? 100 : 0)
    assert.ok(r[k].every((x, i) => x > 0 && x <= r.elapsed[i]))
  }
  for (const k of ['prepareUs', 'finishUs']) times(r[k], split && workers ? 100 : 0)
  const s = stats(r.elapsed)
  assert.deepEqual(s, r.stats)
  assert.equal(r.outputs.length, 120)
  r.outputs.forEach((turn, i) => {
    assert.equal(turn.length, split ? 1 : 4)
    turn.forEach(([id, seq, total, lo, hi], j) => {
      assert.deepEqual([id, seq], [j, i + 1])
      assert.ok([total, lo, hi].every(Number.isFinite) && lo <= hi)
    })
  })
  assert.equal(r.spans.length, 100)
  let overlaps = 0
  for (const spans of r.spans) {
    const slots = Array.from({ length: workers }, (_, i) => i)
    assert.deepEqual(
      spans.map((x) => x[0]),
      mixed && arm === 'a' ? [...slots, ...slots] : slots,
    )
    for (const [, start, end] of spans)
      assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end)
    if (mixed && arm === 'a') continue
    // In the mixed arm only count intersections between village and terrain, never within one side.
    if (
      spans.some(([i, s, e]) =>
        spans.some(
          ([j, u, v]) => i !== j && (!mixed || (i < 2 && j >= 2)) && Math.max(s, u) < Math.min(e, v),
        ),
      )
    )
      overlaps++
  }
  return { ...s, overlaps }
}

function analyze(group) {
  const { test, n, count, rows, threads, checked } = group
  const throughput = test === 'E5',
    mixed = test === 'E7'
  assert.deepEqual(checked, { turns: mixed ? 96 : throughput ? 48 : 12, villageTicks: mixed ? 288 : 0 })
  assert.equal(group.pendingJobs, 0)
  assert.equal(threads.length, count)
  assert.equal(new Set(threads).size, count)
  times([group.cold, group.close], 2)
  assert.deepEqual(
    rows.map((x) => x.order),
    ['ab', 'ba', 'ab', 'ba', 'ab'],
  )
  const pairs = rows.map(({ a, b }) => {
    const x = verifyRun(a, test, count, 'a'),
      y = verifyRun(b, test, count, 'b')
    assert.deepEqual(a.outputs, b.outputs)
    assert.deepEqual(a.outputs, rows[0].a.outputs)
    const ratios = { p95: y.p95 / x.p95, p99: y.p99 / x.p99, speedup: x.sum / y.sum }
    for (const k of ['world', 'terrain'])
      if (mixed) ratios[k] = quantile(b[k], 0.95) / quantile(a[k], 0.95)
    return { x, y, ...ratios, metric: throughput ? ratios.speedup : ratios.p95 }
  })
  const ratios = pairs.map((p) => p.metric)
  assert.deepEqual(ratios, group.ratios)
  const ratio = quantile(ratios)
  assert.equal(ratio, group.ratio)
  const wins = ratios.filter((r) => (throughput ? r > 1 : r < 1)).length
  const overlap = sum(pairs.map((p) => p.y.overlaps))
  const p99 = median(pairs, (p) => p.p99)
  const world = mixed ? median(pairs, (p) => p.world) : null
  const terrain = mixed ? median(pairs, (p) => p.terrain) : null
  const metric = throughput ? 'sum' : 'p95'
  const a = median(pairs, (p) => p.x[metric]),
    b = median(pairs, (p) => p.y[metric])
  const candidate =
    wins >= 4 &&
    overlap > 0 &&
    (mixed
      ? ratio <= 0.9 && world <= 1.05 && terrain <= 1.05
      : p99 <= 1.05 && (throughput ? ratio >= 1.5 : ratio <= 0.8))
  return { test, n, count, metric, a, b, ratio, ratios, wins, p99, overlap, world, terrain, candidate }
}

const values = new Map()
const builds = new Map()
function verify(dir) {
  const candidates = []
  const lines = [
    [
      'host',
      'test',
      'n',
      'workers',
      'metric',
      'A_us',
      'B_us',
      'ratio',
      'min',
      'max',
      'wins',
      'p99_B/A',
      'world_p95_B/A',
      'execution_p95_B/A',
      'overlap',
      'decision',
    ],
  ]
  let core
  for (const host of ['node', 'web']) {
    const { meta, groups } = JSON.parse(
      gunzipSync(readFileSync(join(dir, 'execution-' + host + '.json.gz'))),
    )
    assert.deepEqual([meta.group, meta.platform, meta.smoke, meta.pairs], ['execution', host, false, 5])
    for (const key of ['session', 'lane', 'link', 'plan'])
      assert.match(meta.execution[key], /^[a-f0-9]{64}$/)
    if (core) assert.deepEqual(meta.execution, core)
    core = meta.execution
    const identity = [
      meta.head,
      meta.execution,
      meta.simulation,
      meta.tsc,
      meta.cpu,
      meta.arch,
      meta.release,
      meta.node,
      meta.chromium,
    ]
    if (builds.has(host)) assert.deepEqual(identity, builds.get(host))
    else builds.set(host, identity)
    if (host === 'web') {
      assert.equal(meta.context.isolated, true)
      assert.equal(meta.remaining, 0)
    }
    assert.equal(groups[0].test, 'E8')
    verifyCases(groups[0].cases)
    assert.deepEqual(
      groups.slice(1).map((g) => [g.test, g.n, g.count]),
      matrix,
    )
    const results = groups.slice(1).map(analyze)
    // Session 0 sees identical inputs even if the owner or process changes.
    for (const g of groups.slice(1)) {
      const outputs = g.rows[0].a.outputs
      for (let id = 0; id < outputs[0].length; id++) {
        const key = g.n + '/' + id
        const series = outputs.map((turn) => turn[id])
        if (values.has(key)) assert.deepEqual(series, values.get(key))
        else values.set(key, series)
      }
    }
    for (const r of results) {
      const single = results.find((x) => x.test === r.test && x.n === r.n && x.count === 1)
      const passes = r.candidate && (!single || r.b < single.b)
      const verdict = r.count === 1 ? 'control' : passes ? 'candidate' : 'hold'
      if (verdict === 'candidate') candidates.push([host, r.test, r.n, r.count].join('/'))
      lines.push([
        host,
        r.test,
        r.n,
        r.count,
        r.metric,
        r.a,
        r.b,
        format(r.ratio),
        format(Math.min(...r.ratios)),
        format(Math.max(...r.ratios)),
        r.wins,
        format(r.p99),
        r.world === null ? '-' : format(r.world),
        r.terrain === null ? '-' : format(r.terrain),
        r.overlap,
        verdict,
      ])
    }
  }
  const tsv = lines.map((line) => line.join('\t')).join('\n') + '\n'
  const output = join(dir, 'execution.tsv')
  if (process.argv.includes('--write')) writeFileSync(output, tsv)
  else assert.equal(readFileSync(output, 'utf8'), tsv)
  console.log(
    'Verified E8 on both hosts, ' +
      (lines.length - 1) +
      ' comparisons, ' +
      (lines.length - 1) * 5 * 200 +
      ' measured rounds',
  )
  return candidates
}

const first = verify(dir)
if (!process.env.OUT || process.argv.includes('--both')) {
  const repeat = verify(join(dir, 'repeat'))
  const stable = first.filter((key) => repeat.includes(key))
  console.log('Passed in both runs (host/test/n/workers):', stable)
  for (const host of ['node', 'web']) {
    const sizes = matrix.filter(([test, , count]) => test === 'E6' && count === 2).map(([, n]) => n)
    const pass = sizes.map((n) => stable.includes([host, 'E6', n, 2].join('/')))
    console.log(
      host,
      'adjacent E6 sizes passed:',
      pass.some((yes, i) => yes && pass[i + 1]),
    )
  }
}
