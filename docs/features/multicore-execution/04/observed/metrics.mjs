// All time columns are microseconds unless the column says otherwise. No
// clock or performance threshold is used for admission, deletion or ranking.
import assert from 'node:assert/strict'
import { delta } from '../retest/environment.mjs'
export const sum = (xs) => xs.reduce((a, b) => a + b, 0)
// Elapsed samples and the meter's per-tick block means are stored as whole
// nanoseconds. Add these integers so equal times remain ties in any order.
export function sumTimes(xs) {
  let ns = 0
  for (const us of xs) {
    const tick = Math.round(us * 1000)
    assert(Number.isSafeInteger(tick) && tick >= 0 && tick / 1000 === us)
    ns += tick
  }
  assert(Number.isSafeInteger(ns))
  return ns / 1000
}
const sort = (xs) => xs.toSorted((a, b) => a - b)
export const quantile = (xs, p) => (xs.length ? sort(xs)[Math.ceil((p * xs.length) / 100) - 1] : null)
export function median(xs) {
  if (!xs.length || xs.some((x) => !Number.isFinite(x))) return null
  const ordered = sort(xs),
    middle = Math.floor(xs.length / 2)
  return xs.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2
}
const div = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b > 0 ? a / b : null)
export function clock(probe) {
  const positive = probe.consecutive.filter((t) => t > 0)
  return {
    positive: positive.length,
    min_ns: positive.length ? Math.min(...positive) : null,
    step95_ns: quantile(positive, 95),
    empty95_ns: quantile(probe.empty, 95),
  }
}
export function arm(rec, label) {
  const a = rec.pair[label]
  const x = a.elapsed,
    marks = rec.arms[label]
  const cost = delta(marks.start, marks.end)
  const extended = delta(marks.start, marks.padded ?? marks.end)
  const share = (w) => div(Math.max(0, w.busyMs - w.ownUs / 1000), w.allMs)
  const path = a.selection?.selected ?? a.selection?.last ?? a.placement?.selected ?? 'sync'
  const reason = a.selection?.reason ?? a.selection?.excluded?.reason ?? a.placement?.reason ?? '-'
  return {
    side: label,
    called: a.actual,
    path,
    reason,
    count: x.length,
    zero: x.filter((t) => t === 0).length,
    min: Math.min(...x),
    p50: quantile(x, 50),
    p95: quantile(x, 95),
    p99: quantile(x, 99),
    max: Math.max(...x),
    total: sumTimes(x),
    // Existing meter stores an average per tick for each 100-tick interval.
    block100: a.blocks ? (100 * sumTimes(a.blocks)) / a.blocks.length : null,
    first: a.first,
    open: a.open ?? null,
    setup: a.setup ?? null,
    compile: a.compile ?? null,
    installed: a.installed ?? null,
    prelude: a.prelude ?? a.beforeSplit ?? null,
    split: a.split ?? null,
    close: a.close,
    elapsed_ms: cost.ms,
    process_cpu_ms: rec.slot.host === 'node' ? cost.ownUs / 1000 : null,
    other_cpu: share(cost),
    extended_cpu: share(extended),
    cpu_capacity_ratio: div(cost.allMs, cost.ms * cost.cores),
    launched: a.stopped?.launched ?? 0,
    bytes_high: a.stopped?.high ?? a.selection?.peakBytes ?? 0,
    result: a.hash,
  }
}
export function compare(a, b) {
  assert.equal(a.count, b.count)
  const blocks = Number.isFinite(a.block100) && Number.isFinite(b.block100)
  const difference = (x, y) => (Math.round(x * 1000) - Math.round(y * 1000)) / 1000
  return {
    a50: a.p50,
    b50: b.p50,
    d50: difference(b.p50, a.p50),
    a95: a.p95,
    b95: b.p95,
    d95: difference(b.p95, a.p95),
    a99: a.p99,
    b99: b.p99,
    d99: difference(b.p99, a.p99),
    p95: div(b.p95, a.p95),
    a_total: a.total,
    b_total: b.total,
    d_total: difference(b.total, a.total),
    speed: div(a.total, b.total),
    a100: a.block100,
    b100: b.block100,
    d100: blocks ? difference(b.block100, a.block100) : null,
    speed100: blocks ? div(a.block100, b.block100) : null,
  }
}
export function metricOf(slot) {
  if (slot.host === 'web') return '100'
  return slot.id === 'worldProfile-100-4' ? '_total' : '95'
}
export function aggregate(rows) {
  const first = rows[0],
    k = metricOf(first)
  const med = (key) => {
    const values = rows.map((r) => r[key])
    if (!/^[abd]/.test(key) || !values.every(Number.isFinite)) return median(values)
    return median(values.map((x) => Math.round(x * 1000))) / 1000
  }
  const deltas = rows.map((r) => r['d' + k])
  const scale = k === '95' ? 'p95' : k === '100' ? 'speed100' : 'speed'
  const factors = rows.map((r) => r[scale])
  const hasRatio = factors.every(Number.isFinite)
  const validCount = factors.filter(Number.isFinite).length
  const rank = (p) => (hasRatio ? quantile(factors, p) : null)
  const wins = deltas.filter((x) => x < 0).length,
    ties = deltas.filter((x) => x === 0).length
  const variantKeys = [
    'a50',
    'b50',
    'd50',
    'a95',
    'b95',
    'd95',
    'a99',
    'b99',
    'd99',
    'p95',
    'a_total',
    'b_total',
    'd_total',
    'speed',
    'a100',
    'b100',
    'd100',
    'speed100',
  ]
  return {
    host: first.host,
    stage: first.stage,
    id: first.id,
    role: first.role,
    order: rows.every((r) => r.order === first.order) ? first.order : 'both',
    pairs: rows.length,
    metric: scale,
    ...Object.fromEntries(variantKeys.map((key) => [key, med(key)])),
    a_zero: sum(rows.map((r) => r.a_zero)),
    b_zero: sum(rows.map((r) => r.b_zero)),
    wins,
    ties,
    losses: rows.length - wins - ties,
    median_abs_delta: median(deltas.map(Math.abs)),
    ratios: validCount,
    ratio_min: rank(1),
    ratio_q25: rank(25),
    ratio_q75: rank(75),
    ratio_max: rank(100),
    // Display raw order statistics only for a complete 23-pair order.
    fifth: hasRatio && rows.length === 23 ? sort(factors)[4] : null,
    nineteenth: hasRatio && rows.length === 23 ? sort(factors)[18] : null,
  }
}
export function summarize(pairs) {
  const groups = new Map()
  for (const p of pairs) {
    const key = p.host + '/' + p.id + '/' + p.role
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(p)
  }
  return [...groups.values()].flatMap((group) =>
    ['both', 'AB', 'BA'].flatMap((o) => {
      const rows = group.filter((r) => o === 'both' || r.order === o)
      return rows.length ? [aggregate(rows)] : []
    }),
  )
}
export const fields = (slot) => ({
  host: slot.host,
  no: slot.no,
  stage: slot.stage,
  id: slot.id,
  role: slot.role,
  block: slot.block,
  order: slot.order,
})
export function analyze(record, events) {
  const { slot } = record
  const key = fields(slot)
  const a = arm(record, 'A'),
    b = arm(record, 'B')
  const [before, after] = [record.pre, record.post].map(clock)
  const pair = {
    ...key,
    ...compare(a, b),
    a_zero: a.zero,
    b_zero: b.zero,
    step95_before_ns: before.step95_ns,
    step95_after_ns: after.step95_ns,
    empty95_before_ns: before.empty95_ns,
    empty95_after_ns: after.empty95_ns,
    load_start: record.startLoad[0],
    load_end: record.endLoad[0],
    prepare_ms: events.pending.at - events.request.at,
    pair_ms: events.complete.at - events.pending.at,
    receipt: events.complete.ref.digest,
  }
  return {
    pair,
    arms: [
      { ...key, ...a },
      { ...key, ...b },
    ],
  }
}
