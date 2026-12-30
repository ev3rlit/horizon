// Recompute paired decisions directly from the raw observations. No benchmark imports.
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = process.env.OUT ?? join(import.meta.dirname, 'measurements')
const names = [
  'audit-node',
  'audit-web',
  'replay-node',
  'compute-node',
  'compute-web',
  'compute-plain',
  'world-node',
  'world-web',
  'screen-web',
  'mixed-web',
]
const selected = process.argv.slice(2).filter((a) => a !== '--write')
const rows = [
  [
    'run',
    'test',
    'variant',
    'rows_or_bytes',
    'ops',
    'workers',
    'metric',
    'A_us',
    'B_us',
    'median_ratio',
    'min_ratio',
    'max_ratio',
    'pairs_B_faster',
    'p99_B_over_A',
    'overlap_ticks',
  ],
]
const q = (values, p = 0.5) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
const total = (v) => v.reduce((a, b) => a + b, 0)
const fmt = (v) => (Number.isFinite(v) ? +v.toFixed(4) : '-')
const ratio = (a, b) => (a > 0 ? b / a : NaN)
let samples = 0,
  comparisons = 0,
  source,
  revision
for (const id of selected.length ? selected : names) {
  const { meta, groups } = JSON.parse(gunzipSync(readFileSync(join(dir, id + '.json.gz'))))
  assert.equal(meta.group + '-' + meta.platform, id)
  assert.equal(meta.smoke, false)
  assert.equal(meta.pairs, 5)
  assert(meta.head && meta.simulation)
  assert.equal(meta.head, (revision ??= meta.head))
  assert.equal(meta.simulation, (source ??= meta.simulation))
  if (meta.platform !== 'node') {
    assert.equal(meta.remaining, 0)
    assert.equal(meta.context.secure, true)
    assert.equal(meta.context.isolated, meta.platform === 'web')
    assert.equal(meta.context.sab, meta.platform === 'web')
  }
  const unique = new Set()
  for (const g of groups) {
    if (g.test === 'lifetime') {
      assert.equal(new Set(g.threads).size, g.count)
      continue
    }
    const key = [g.test, g.variant, g.n, g.ops, g.count].join('/')
    assert(!unique.has(key), key)
    unique.add(key)
    if (g.test === 'counterexamples') {
      assert.deepEqual(g.rejected, ['missing', 'order', 'stale', 'negativeZero'])
      assert.deepEqual(
        g.decisions.map((x) => x.kind),
        ['clean', 'cross', 'shared', 'target', 'divide', 'emit'],
      )
      assert.deepEqual(
        g.decisions[0].ranges,
        [0, 8, 16, 24].map((start) => ({ start, end: start + 8 })),
      )
      assert(g.decisions.slice(1).every((x) => x.reason === 'single-job'))
      assert.deepEqual(
        g.decisions.map((x) => x.selected),
        ['parallel', ...Array(5).fill('serial')],
      )
      assert.deepEqual(
        g.dependent.map((r) => [r.commits, r.drops, r.reserve]),
        [
          [1, 0, 9998],
          [0, 1, 10000],
        ],
      )
      assert(
        g.dependent.every((r) => r.stale === 'execution.staleCompletion' && r.duplicate === r.stale),
      )
      continue
    }
    if (g.test === 'E0-trace') {
      assert.equal(g.counts.dispatch, 1)
      for (const field of ['stage', 'run', 'settle']) assert.equal(g.counts[field], g.n)
      assert.equal(g.counts.publish, 2 * g.n)
      continue
    }
    assert.equal(g.rows.length, 5)
    const header = [id, g.test, g.variant, g.n, g.ops ?? '', g.count]
    function verify(run, xs, N) {
      assert.equal(xs.length, N)
      assert(xs.every((t) => Number.isFinite(t) && t >= 0))
      assert.equal(run.stats.sum, total(xs))
      for (const p of [50, 95, 99]) assert.equal(run.stats['p' + p], q(xs, p / 100))
      samples += N
    }
    if (g.test === 'E1') {
      for (const r of g.rows) verify(r, r.times, 500)
      rows.push([
        ...header,
        'roundtrip_p95',
        '-',
        q(g.rows.map((r) => r.stats.p95)),
        ...Array(6).fill('-'),
      ])
      continue
    }
    const world = g.test === 'E4'
    const replay = g.test === 'replay'
    const mixed = g.test === 'mixed'
    if (world) {
      assert.equal(g.checked, 14 * g.n)
      assert.equal(new Set(g.threads).size, g.count)
    } else if (mixed) {
      assert.equal(g.count, 4)
      assert.equal(g.worlds, 4)
      assert(g.rows.every(({ a, b }) => a.width + '-to-' + b.width === g.variant))
      assert.equal(new Set(g.threads).size, 4)
    } else if (replay) {
      assert.equal(g.checked, 5500)
      assert.equal(new Set(g.threads).size, 4)
    } else {
      assert.equal(g.proof.ticks, 12)
      if (g.count) {
        assert.equal(g.proof.work.length, g.proof.ticks)
        assert(g.proof.work.every((w) => w.length === g.count))
        assert(g.proof.overlap >= 0 && g.proof.overlap <= g.proof.ticks)
      }
      if (g.count > 1) {
        assert.equal(g.proof.reverse, 6)
        assert.equal(new Set(g.proof.threads).size, g.count)
        if (g.proof.overlap)
          assert(
            g.proof.intervals.some((iv) =>
              iv.some(([a, b], i) => iv.slice(i + 1).some(([x, y]) => Math.max(a, x) < Math.min(b, y))),
            ),
          )
      }
    }
    for (const r of g.rows) {
      for (const run of [r.a, r.b]) verify(run, run.elapsed, world || mixed ? 100 : 500)
      if (world) {
        assert.equal(r.b.work.length, 100)
        assert(r.b.work.every((w) => w.length === g.count))
        assert(r.b.overlap >= 0 && r.b.overlap <= 100)
      }
    }
    function paired(metric, get, throughput = false, checkRaw = false) {
      const pairs = g.rows.map((row) => [get(row.a), get(row.b)])
      const qs = pairs.map(([a, b]) => (throughput ? ratio(b, a) : ratio(a, b)))
      if (checkRaw) {
        const raw = qs.map((x) => (Number.isFinite(x) ? x : null))
        assert.deepEqual(g.ratios, raw)
        if (qs.every(Number.isFinite)) assert.equal(g.ratio, q(qs))
      }
      const valid = qs.every(Number.isFinite)
      const ratio99 =
        metric === 'tick_p95' ? q(g.rows.map((r) => ratio(r.a.stats.p99, r.b.stats.p99))) : null
      rows.push([
        ...header,
        metric,
        fmt(q(pairs.map((a) => a[0]))),
        fmt(q(pairs.map((a) => a[1]))),
        valid ? fmt(q(qs)) : '-',
        fmt(Math.min(...qs)),
        fmt(Math.max(...qs)),
        qs.filter((x) => (throughput ? x > 1 : x < 1)).length,
        fmt(ratio99),
        world ? total(g.rows.map((r) => r.b.overlap)) : (g.proof?.overlap ?? '-'),
      ])
    }
    comparisons++
    paired(replay ? 'replay_p95' : 'tick_p95', (r) => q(r.elapsed, 0.95), false, !world)
    if (world) paired('throughput', (r) => total(r.elapsed), true, true)
    if (['E0', 'E2', 'E3'].includes(g.test) && (g.n <= 1025 || meta.platform === 'plain'))
      paired('mean_per_tick_in_blocks_of_100', (r) => q(r.coarse) / 100)
    if (g.variant === 'display') {
      for (const field of ['host', 'submitted', 'elapsed', 'late']) {
        for (const mode of ['all', 'grid', 'pair']) {
          paired(field + '_' + mode + '_p95', (r) => {
            const data = r[field].filter((_, i) => mode === 'all' || r.modes[i] === mode)
            assert.equal(data.length, mode === 'all' ? 100 : 50)
            return q(data, 0.95)
          })
        }
      }
    }
  }
  if (meta.group === 'audit') assert(unique.has('counterexamples////'))
  if (id === 'replay-node')
    for (const k of [1, 8, 32, 128]) assert(unique.has('replay/trials/1025/' + k + '/4'))
  if (id === 'screen-web') assert(unique.has('E4/display/100//4'))
  if (id === 'compute-plain') assert(unique.has('E2/transfer/1025/1/2'))
  if (id === 'mixed-web')
    for (const variant of ['0-to-1', '1-to-2', '0-to-2'])
      assert(unique.has('mixed/' + variant + '/8192/32/4'))
  if (['compute-node', 'compute-web'].includes(id)) {
    for (const n of [8192, 1025, 32]) assert(unique.has('E0-trace//' + n + '//'))
    assert.equal(groups.filter((g) => g.test === 'E1').length, 36)
    for (const mode of ['copy', 'transfer', 'shared']) {
      for (const count of [1, 2, 4])
        for (const bytes of [0, 4096, 65536, 1048576])
          assert(unique.has(['E1', mode, bytes, '', count].join('/')))
      assert(unique.has(['E2', mode, 8192, 1, 4].join('/')))
    }
    for (const [n, k] of [
      [8192, 1],
      [1025, 1],
      [32, 1],
      [8192, 8],
      [8192, 32],
      [8192, 0],
    ]) {
      assert(unique.has(['E0', 'batch', n, k, 0].join('/')))
      for (const c of k ? [1, 2, 4] : [1, 2])
        assert(groups.filter((g) => g.n === n && g.ops === k && g.count === c).length >= 2)
    }
  }
  if (id.startsWith('world-')) {
    for (const n of [1, 10, 100])
      for (const c of n === 1 ? [1] : [1, 2, 4]) assert(unique.has('E4/resident/' + n + '//' + c))
    assert(unique.has('E4/skew/100//4'))
  }
  console.log(id, groups.length, 'records')
}
const result = rows.map((row) => row.join('\t')).join('\n') + '\n'
if (process.argv.includes('--write')) {
  assert(!selected.length)
  writeFileSync(join(dir, 'summary.tsv'), result)
} else if (!selected.length) assert.equal(result, readFileSync(join(dir, 'summary.tsv'), 'utf8'))
console.log({ samples, comparisons, source })
