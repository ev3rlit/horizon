// Read only the frozen 04 receipts. No engine, timing harness or validation inputs.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { campaigns, planned } from '../../04/campaign.mjs'
import { q, sum, summarize } from '../../04/metrics.mjs'
import { matrix, readCondition } from '../../04/verify.mjs'
import { split, scenarios, finishDiagnostics } from './paths.mjs'

const here = import.meta.dirname
const table = (name) =>
  readFileSync(join(here, '../../04/tables', name), 'utf8')
    .trimEnd()
    .split('\n')
const checksums = new Map(table('observations.sha256').map((line) => line.split('  ').reverse()))
const [header, ...lines] = table('decisions.tsv')
const fields = header.split('\t')
const decisions = lines.map((line) => {
  const values = line.split('\t')
  assert.equal(values.length, fields.length)
  return Object.fromEntries(fields.map((k, i) => [k, values[i]]))
})
const mode = process.argv[2] ?? '--check'
assert(['--check', '--write'].includes(mode))
function save(name, rows) {
  const keys = [...new Set(rows.flatMap(Object.keys))]
  const fmt = (v) => {
    if (typeof v !== 'number') return v ?? '-'
    assert(Number.isFinite(v))
    return Number(v.toFixed(6))
  }
  const text = [keys, ...rows.map((r) => keys.map((k) => fmt(r[k])))]
    .map((row) => row.join('\t') + '\n')
    .join('')
  const out = join(here, name + '.tsv')
  if (mode === '--write') writeFileSync(out, text)
  else assert.equal(readFileSync(out, 'utf8'), text, name)
  console.log(name, rows.length)
}
const used = new Map()
function read(stage, host, id) {
  const path = 'data/' + [stage, host, id].join('/') + '.json.gz'
  if (!used.has(path)) {
    const { report, sha256 } = readCondition(stage, host, id)
    assert.equal(sha256, checksums.get(path), path)
    assert(report.complete)
    assert.equal(report.meta.source, campaigns[stage].source)
    // The original A receipts predate the additional tree field.
    if (stage !== 'A' || report.meta.tree) assert.equal(report.meta.tree, campaigns[stage].tree)
    used.set(path, report)
  }
  return used.get(path)
}
const key = ({ meta, cfg }) => ({ build: meta.stage, host: meta.platform, case: cfg.id })
const timing = (p) => ({
  pair: p.number,
  order: p.order,
  load_start: p.point.load[0],
  load_end: p.stopped.load[0],
})
function serial(p) {
  for (const r of [p.A, p.B]) {
    assert.equal((r.placement ?? r.selection).selected, 'serial')
    assert.equal(r.stopped.launched, 0)
    assert(r.timing.every((t) => t.packets.length === 0))
  }
}
const misses = decisions.filter((d) => d.status === 'miss' || d.status === 'unresolved')
const latency = [],
  resolution = [],
  world = [],
  finish = [],
  sensitivity = [],
  opening = [],
  fallback = []
function openingCost(doc) {
  const setup = (r) => r.installed ?? r.setup
  const total = (r) => sum(r.elapsed)
  for (const p of doc.pairs) {
    const { A, B } = p
    opening.push({
      ...key(doc),
      ...timing(p),
      a_setup_us: setup(A),
      b_setup_us: setup(B),
      a_us: total(A),
      b_us: total(B),
      speed: total(A) / total(B),
      speed_with_setup: (setup(A) + total(A)) / (setup(B) + total(B)),
    })
  }
}
function inspectWorld(doc) {
  openingCost(doc)
  const model = doc.pairs.map(split)
  for (const [i, { a, b, cost, slots, otherLongest }] of model.entries()) {
    assert.equal(doc.pairs[i].B.stopped.launched, 4)
    finish.push({ ...key(doc), ...timing(doc.pairs[i]), ...finishDiagnostics(model[i].groups) })
    const gap = Math.max(0, b - a / 1.5)
    world.push({
      ...key(doc),
      ...timing(doc.pairs[i]),
      a_us: a,
      b_us: b,
      speed: a / b,
      required_cut: gap / b,
      required_ordinary_cut: gap / (b - cost.checkpoint),
      ...cost,
      run_last_by_slot: slots.join('/'),
      run_last_shorter: otherLongest,
    })
  }
  for (const row of scenarios(model)) sensitivity.push({ ...key(doc), ...row })
}
for (const d of misses) {
  const { host, case: id, evidence_build: stage } = d
  const history = Object.keys(campaigns).filter((s) => planned(s, host).includes(id))
  assert.equal(history.filter((s) => s === 'A' || campaigns[s].adopted).at(-1), stage)
  assert.equal(history.length * 5, Number(d.pairs_used))
  assert.equal(20 - history.length * 5, Number(d.pairs_left))
  const doc = read(stage, host, id),
    check = summarize(doc)
  assert.equal(check.status, d.status)
  assert.deepEqual(check.thresholds, [d.miss])
  if (d.miss === 'throughput') {
    for (const s of history) inspectWorld(read(s, host, id))
    continue
  }
  if (d.miss === 'resolution') {
    for (const p of doc.pairs) {
      const row = { ...key(doc), ...timing(p), clock_us: check.clock }
      for (const side of ['A', 'B']) {
        const x = p[side].elapsed
        row[side + '_zeros'] = x.filter((t) => t === 0).length
        row[side + '_p50_us'] = q(x)
        row[side + '_p95_us'] = q(x, 0.95)
        row[side + '_unresolved'] = Number(q(x) === 0 || q(x, 0.95) <= check.clock)
      }
      row.block100_p95 = q(p.B.blocks, 0.95) / q(p.A.blocks, 0.95)
      resolution.push(row)
    }
    continue
  }
  assert.equal(d.miss, 'p95')
  for (const p of doc.pairs) {
    if (['worldAuto', 'auto'].includes(doc.cfg.kind)) serial(p)
    const a = p.A.elapsed,
      b = p.B.elapsed,
      midA = q(a),
      midB = q(b),
      limit = q(a, 0.95) * 1.05
    const excess = b.filter((t) => t > limit).length
    latency.push({
      ...key(doc),
      ...timing(p),
      n: b.length,
      a_p50_us: midA,
      b_p50_us: midB,
      a_p95_us: q(a, 0.95),
      b_p95_us: q(b, 0.95),
      p50: midB / midA,
      p95: q(b, 0.95) / q(a, 0.95),
      p99: q(b, 0.99) / q(a, 0.99),
      speed: sum(a) / sum(b),
      above_limit: excess,
      excess_count: Math.max(0, excess - (b.length - Math.ceil(0.95 * b.length))),
      a_over_5x_p50: a.filter((t) => t > 5 * midA).length,
      b_over_5x_p50: b.filter((t) => t > 5 * midB).length,
    })
  }
}
// All automatic serial fallbacks in 04A, including successful ones. Not an A/A experiment.
for (const host of ['node', 'web']) {
  for (const [id, { cfg }] of matrix(host)) {
    if (!['auto', 'worldAuto'].includes(cfg.kind)) continue
    const doc = read('A', host, id)
    const ratios = doc.pairs.map((p) => {
      serial(p)
      return q(p.B.elapsed, 0.95) / q(p.A.elapsed, 0.95)
    })
    fallback.push({
      ...key(doc),
      ...Object.fromEntries(ratios.map((x, i) => [doc.pairs[i].order + (i + 1), x])),
      below: ratios.filter((x) => x < 1 / 1.05).length,
      above: ratios.filter((x) => x > 1.05).length,
    })
  }
}
const explicit = read('A', 'node', 'resident-100-4'),
  profile = read('A', 'node', 'worldProfile-100-4')
assert.deepEqual(explicit.meta.hashes, profile.meta.hashes)
assert.equal(explicit.pairs[0].A.hash, profile.pairs[0].A.hash)
inspectWorld(explicit)
for (const id of ['sessions-32-1', 'sessions-32-4', 'executionProfile-32-4'])
  openingCost(read('A', 'web', id))
assert.deepEqual(
  [misses.length, latency.length, resolution.length, fallback.length, world.length],
  [9, 20, 20, 20, 20],
)
for (const [name, rows] of Object.entries({
  latency,
  resolution,
  fallback,
  world,
  finish,
  sensitivity,
  opening,
}))
  save(name, rows)
console.log('Verified 04 archives', used.size)
