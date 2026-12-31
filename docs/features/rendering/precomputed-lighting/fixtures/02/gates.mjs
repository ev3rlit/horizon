// Synthetic boundary and rejection vectors for the H0 collector. Integer ticks, no wall clock.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const { unit } = read('cases.json')
const { frames: n, views, segments, hz } = read('observations.json')
const period = unit.period
assert.equal(period * hz, 3000000)
const grids = ['visibility', 'depth', 'surface', 'lighting', 'composite', 'present']
function check(value, why) {
  if (!value) throw Error(why)
}
function reject(fn, reason) {
  assert.throws(fn, (e) => e.message === reason)
}
const p95 = (list) => [...list].sort((a, b) => a - b)[Math.ceil(0.95 * list.length) - 1]
function cadence(t) {
  const gaps = t.slice(1).map((v, i) => v - t[i])
  const elapsed = t.at(-1) - t[0]
  check(elapsed > 0 && gaps.every((g) => g >= 0), 'clock.order')
  return {
    fps: (3000000 * gaps.length) / elapsed,
    tail: p95(gaps),
    ties: gaps.filter((g) => g === 0).length,
  }
}
function segment(rows, view) {
  check(rows.length === n, 'frame.count')
  for (const [i, r] of rows.entries()) {
    check(r.id === i && r.time === i / hz, 'frame.index')
    check(r.unit === unit.clock, 'clock.unit')
    for (const stage of grids)
      check(r[stage]?.length === 2 && view.size.every((w, k) => r[stage][k] === w), 'grid.' + stage)
    check(!r.synthetic && r.full, 'grid.active')
    check(Number.isInteger(r.pending) && r.pending >= 0 && r.pending <= 2, 'queue.limit')
    check(
      [r.input, r.submit, r.done].every(Number.isSafeInteger) &&
        r.input <= r.submit &&
        r.submit <= r.done,
      'clock.invalid',
    )
    if (i) check(rows[i - 1].input <= r.input && rows[i - 1].submit <= r.submit, 'input.order')
  }
  const c = cadence(rows.map((r) => r.done))
  check(c.fps >= 60, 'completion.fps')
  check(c.tail <= period, 'completion.p95')
  // CPU completion notifications and physical display events can arrive in either order.
  check(
    rows.every(
      (r, i) =>
        !r.repeated &&
        (r.shown == null ||
          (r.presentedId === i && Number.isSafeInteger(r.shown) && r.shown >= r.submit)),
    ),
    'display.identity',
  )
  if (rows.some((r) => r.shown == null)) return 'display.unknown'
  const d = cadence(rows.map((r) => r.shown))
  check(d.fps >= 60 && !d.ties, 'display.rate')
  return 'pass'
}
function make(view) {
  return Array.from({ length: n }, (_, i) => ({
    id: i,
    time: i / hz,
    unit: unit.clock,
    full: true,
    pending: 1,
    input: i * period,
    submit: i * period + 50,
    done: (i + 1) * period,
    shown: (i + 1) * period + 50,
    presentedId: i,
    ...Object.fromEntries(grids.map((k) => [k, view.size])),
  }))
}
assert.equal(views.length * segments.length * 2 * 3 * n, 86400)
for (const v of views) assert.equal(segment(make(v), v), 'pass')
const v = views[0]
const change = (fn) => {
  const rows = make(v)
  fn(rows)
  return segment(rows, v)
}
for (const k of grids) reject(() => change((a) => (a[88][k] = [540, 960])), 'grid.' + k)
for (const [edit, reason] of [
  [(a) => a.pop(), 'frame.count'],
  [(a) => (a[8].id = 7), 'frame.index'],
  [(a) => (a[7].time = 7 / 24), 'frame.index'],
  [(a) => (a[3].full = false), 'grid.active'],
  [(a) => (a[2].unit = 's'), 'clock.unit'],
  [(a) => (a[0].pending = 3), 'queue.limit'],
  [(a) => (a[5].done = a[5].input), 'clock.invalid'],
  [(a) => (a[6].done += 1.5 * period), 'clock.order'],
  [(a) => a[n - 1].done++, 'completion.fps'],
  [(a) => (a[5].presentedId = 4), 'display.identity'],
  [(a) => (a[15].repeated = true), 'display.identity'],
  [
    (a) => {
      a[20].shown = null
      a[15].repeated = true
    },
    'display.identity',
  ],
  [(a) => a[n - 1].shown++, 'display.rate'],
])
  reject(() => change(edit), reason)
assert.equal(
  change((a) => (a[20].shown = null)),
  'display.unknown',
)
// 719 gaps. With 35 long ones the 684th value still meets the bound, with 36 it fails.
const delayed = (count) =>
  change((a) => {
    for (let i = 0; i < count; i++) a[2 * i + 1].done += 1
  })
assert.equal(delayed(35), 'pass')
reject(() => delayed(36), 'completion.p95')
assert.equal(
  change((a) => (a[4].done = a[5].done)),
  'pass',
)
function startup(a, b) {
  for (const o of [a, b]) {
    check(!o.wait && !o.bake && o.control && o.main, 'startup.empty')
    check(o.start <= o.ready && o.ready <= o.first, 'startup.order')
  }
  check(b.first - b.ready - (a.first - a.ready) <= period, 'startup.slow')
}
const cold = { start: 0, ready: 100, first: 100 + period, control: true, main: true }
startup(cold, { ...cold, first: cold.first + period })
reject(() => startup(cold, { ...cold, first: cold.first + period + 1 }), 'startup.slow')
reject(() => startup(cold, { ...cold, wait: true }), 'startup.empty')
function edit(times) {
  return (
    times.length >= 20 && times.every((t) => Number.isFinite(t) && t >= 0) && p95(times) <= 2 * period
  )
}
assert.ok(edit([...Array(19).fill(period * 2), 3 * period]))
assert.ok(!edit([...Array(18).fill(period * 2), 3 * period, 3 * period]))
assert.ok(!edit(Array(19).fill(period)))
function converged(mask, rows, elapsed) {
  const visible = mask.filter(Boolean).length
  check(visible > 0 && mask.length === rows.length, 'mask')
  check(
    rows.every(
      (s, i) =>
        s &&
        Number.isFinite(s.c) &&
        s.c >= 0 &&
        s.c <= 1 &&
        (!s.c || (mask[i] && s.current && s.count > 0 && s.published && s.c <= s.support)),
    ),
    'false.confidence',
  )
  return (
    elapsed >= 0 &&
    elapsed <= 6000000 &&
    rows.filter((s, i) => mask[i] && s.c >= 0.8).length >= 0.9 * visible
  )
}
const covered = Array(100).fill(true)
const valid = { c: 0.8, current: true, count: 6, published: true, support: 0.8 }
const rows = covered.map((_, i) => (i < 90 ? valid : { c: 0 }))
assert.ok(converged(covered, rows, 6000000))
assert.ok(!converged(covered, rows, 6000001))
assert.ok(!converged(covered, [{ c: 0 }, ...rows.slice(1)], 6000000))
reject(() => converged(covered, rows.slice(1), 1), 'mask')
reject(() => converged([false, ...covered.slice(1)], rows, 1), 'false.confidence')
for (const fake of [{ current: false }, { count: 0 }, { published: false }, { support: 0.4 }])
  reject(() => converged(covered, [{ ...valid, ...fake }, ...rows.slice(1)], 1), 'false.confidence')
function samples(runs) {
  check(runs.length === unit.seeds.length, 'reference.seeds')
  for (const [i, run] of runs.entries()) {
    check(run.seed === unit.seeds[i] && run.raw, 'reference.source')
    let first = 0
    for (const [lo, hi] of run.ranges) {
      check(first === lo && Number.isInteger(hi) && hi > lo, 'reference.range')
      first = hi
    }
    check(first === unit.spp, 'reference.count')
  }
}
const pair = unit.seeds.map((seed) => ({
  seed,
  raw: true,
  ranges: [
    [0, 100],
    [100, 256],
  ],
}))
samples(pair)
for (const [bad, why] of [
  [{ seed: 1306 }, 'reference.source'],
  [{ raw: false }, 'reference.source'],
  [
    {
      ranges: [
        [0, 128],
        [127, 256],
      ],
    },
    'reference.range',
  ],
  [{ ranges: [[0, 255]] }, 'reference.count'],
])
  reject(() => samples([pair[0], { ...pair[1], ...bad }]), why)
console.log(
  'H0/H6 design vectors: 720 unique frames, 6 grids, startup, edit, completion vs display, confidence and reference rejection boundaries passed.',
)
