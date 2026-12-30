// Offline. No launches, host clock calls or measurements.
import test from 'node:test'
import assert from 'node:assert/strict'
import { actual, details, queue, read, registry, plan } from './plan.mjs'
import { arm, clock, compare, median, quantile, summarize, fields, sumTimes } from './metrics.mjs'
import { diagnostics, overlap, webWindows } from './detail.mjs'
import { verifyPair } from './validate.mjs'
import { reference } from '../retest/evidence.mjs'

const cost = (p95, total = p95 * 100, block100 = null) => ({
  count: 100,
  p50: p95 / 2,
  p95,
  p99: p95 * 2,
  total,
  block100,
})
const row = (slot, a, b) => ({ ...fields(slot), ...compare(cost(a), cost(b)), a_zero: 0, b_zero: 0 })
test('equal observed nanoseconds stay tied for different partitions and ordering', () => {
  assert.equal(sumTimes([0.1, 0.2]), sumTimes([0.3]))
  assert.equal(sumTimes([0.001, 126345.828, 9.125]), sumTimes([126354.954]))
  assert.throws(() => sumTimes([0.0005]))
})
test('100-tick windows respect BA, retain zeros and use the two outer clock reads', () => {
  const slot = queue.web.find((r) => r.role === 'AB' && r.order === 'BA')
  const a = {
    elapsed: [...Array(100).fill(0), ...Array(400).fill(5)],
    blocks: [1.15, 5.15, 5.35, 5.45, 5.05],
  }
  const windows = webWindows({ slot, pair: { A: { ...a, actual: 'A' }, B: { ...a, actual: 'B' } } })
  assert.equal(windows.length, 10)
  assert.equal(windows[0].called, 'B')
  assert.equal(windows[0].position, 1)
  assert.equal(windows[0].zero, 100)
  assert.equal(windows[0].p95, 0)
  assert.equal(Math.round(windows[0].window_us), 115)
  assert.equal(windows[1].first_tick, 101)
  assert.equal(windows[5].side, 'A')
  assert.equal(windows[9].last_tick, 500)
  assert.equal(windows[9].p50, 5)
})
test('pre-registered hosts cover every role and both orders even when every time is slow', () => {
  const reg = read(registry)
  assert.deepEqual(reg.queue, queue)
  const roles = {}
  for (const c of plan.conditions) {
    const list = queue[c.host].filter((s) => s.id === c.id)
    for (const role of [
      ...c.controls.map((x) => x + x),
      'AB',
      ...(c.host === 'node' ? ['trace'] : []),
    ]) {
      const xs = list.filter((s) => s.role === role)
      const n = role === 'AB' ? 23 : role === 'trace' ? 1 : 5
      for (const order of ['AB', 'BA']) {
        const blocks = xs.filter((x) => x.order === order).map((x) => x.block)
        assert.deepEqual(
          blocks,
          Array.from({ length: n }, (_, i) => i + 1),
        )
      }
    }
    for (const s of list) roles[s.stage] = (roles[s.stage] ?? 0) + 1
  }
  assert.deepEqual(roles, { P0: 80, P1: 66, P2: 368, P3: 10 })
})
test('keep coarse readings, ties and all zeros; never convert an undefined speed into zero', () => {
  const coarse = clock({ consecutive: [0, 0, 5000, 0], empty: [0, 0, 0, 0] })
  assert.deepEqual(coarse, { positive: 1, min_ns: 5000, step95_ns: 5000, empty95_ns: 0 })
  const key = queue.web.find((s) => s.role === 'AB')
  const xs = [
    [0, 0, 170, 170],
    [5, 5, 170, 180],
    [0, 5, 180, 130],
  ].map(([a, b, x, y], i) => ({
    ...fields(key),
    order: i % 2 ? 'AB' : 'BA',
    ...compare(cost(a, a, x), cost(b, b, y)),
    a_zero: 80,
    b_zero: 70,
  }))
  const all = summarize(xs)[0]
  assert.equal(all.pairs, 3)
  assert.equal(all.p95, null)
  assert.equal(all.speed, null)
  assert.equal(all.speed100, 1)
  assert.equal(all.a_zero, 240)
  assert.deepEqual([all.wins, all.ties, all.losses], [1, 1, 1])
  assert.equal(all.d100, 0)
})
test('p95 is nearest rank per arm; paired differences and ratios are calculated before medians', () => {
  const s = queue.node.find((x) => x.role === 'AB' && x.id !== 'worldProfile-100-4')
  const list = [
    [2, 10],
    [3, 2],
    [30, 29],
  ].map(([a, b]) => row(s, a, b))
  const result = summarize(list)[0]
  assert.equal(result.d95, -1)
  assert.equal(result.b95 - result.a95, 7)
  assert.equal(result.p95, 29 / 30)
  assert.notEqual(result.p95, result.b95 / result.a95)
  assert.equal(quantile([...Array(95).fill(7), ...Array(5).fill(19)], 95), 7)
  assert.equal(median([1, 4, 6, 100]), 5)
})
test('a single extreme observation stays visible in its proper order', () => {
  const s = queue.node.find((x) => x.role === 'AB' && x.id === 'sync-10-0')
  const rows = queue.node
    .filter((x) => x.id === s.id && x.role === 'AB')
    .map((slot, i) => row(slot, 100, i === 0 ? 100000 : 100))
  const [both, ab, ba] = summarize(rows)
  assert.equal(both.pairs, 46)
  assert.equal(both.ratio_max, 1000)
  assert.equal(both.fifth, null)
  assert.equal(ab.pairs, 23)
  assert.equal(ba.pairs, 23)
  assert.equal(ab.nineteenth, 1)
  assert.equal(ba.fifth, 1)
  assert.equal(both.losses, 1)
  assert.equal(both.ties, 45)
})
test('village speed includes both checkpoint rounds and counts the actual worker path', () => {
  const s = queue.node.find((x) => x.id === 'worldProfile-100-4' && x.role === 'AB')
  const a = cost(100, 20000),
    b = cost(400, 10000)
  const data = { ...fields(s), ...compare(a, b), a_zero: 0, b_zero: 0 }
  const [metrics] = summarize([data])
  assert.equal(metrics.speed, 2)
  assert.equal(metrics.wins, 1)
  assert.equal(metrics.p95, 4)
  const ref = reference(s.id)
  const pair = { order: s.order, audit: ref.audit }
  for (const k of 'AB') pair[k] = { ...ref.pairs[0][k], actual: k }
  verifyPair(s, pair)
  const mutated = structuredClone(pair)
  mutated.B.timing[84].packets = mutated.B.timing[84].packets.filter((p) => p[5] !== 'checkpoint')
  assert.throws(() => verifyPair(s, mutated))
})
test('measure the 100-tick times without replacing a 5 microsecond single-tick p95', () => {
  const t0 = { ms: 0, cores: 10, busy: 0, idle: 0, user: 0, system: 0 }
  const t1 = { ...t0, ms: 50, busy: 120, idle: 380 }
  const record = {
    slot: { host: 'web' },
    arms: { A: { start: t0, end: t1 } },
    pair: { A: { elapsed: [...Array(470).fill(0), ...Array(30).fill(5)], blocks: [1, 2, 3, 4, 5] } },
  }
  const a = arm(record, 'A')
  assert.equal(a.p50, 0)
  assert.equal(a.p95, 5)
  assert.equal(a.block100, 300)
  assert.equal(a.zero, 470)
  assert.equal(a.other_cpu, 0.24)
})
test('meter paths are checked independently of their time measurements', () => {
  for (const c of plan.conditions.filter((c) => c.host === 'web'))
    for (const role of ['AA', 'AB']) {
      const s = queue.web.find((x) => x.id === c.id && x.role === role)
      const r = reference(c.id).pairs[0]
      const p = { order: s.order }
      for (const label of s.order) {
        const a = actual(s, label)
        p[label] = {
          ...r[a],
          actual: a,
          elapsed: Array(details(c.id).cfg.count).fill(label === 'A' ? 0 : 1000000),
        }
      }
      verifyPair(s, p)
      const bad = structuredClone(p)
      bad.B.selection.scalar++
      assert.throws(() => verifyPair(s, bad))
      const mismatch = structuredClone(p)
      mismatch.B.hash = '0'.repeat(64)
      assert.throws(() => verifyPair(s, mismatch))
    }
})
test('diagnostic joins exclude warmups, do not double count nested GC or remove slow rounds', () => {
  const gc = [
    [0, 2],
    [1, 3],
    [1, 1],
    [5, 2],
  ]
  assert.equal(overlap(0, 6, gc), 5)
  const spans = [0, 1, 200, 0, 1, 5, 1000, 0, 6, 7, 300, 0]
  const slot = queue.node.find((s) => s.role === 'trace')
  const pair = { A: { elapsed: [4000, 1000] }, B: { elapsed: [4000, 1000] } }
  const rows = diagnostics({
    slot,
    pair,
    cfg: { warm: 1, count: 2 },
    trace: { gc, spans: { A: spans, B: spans } },
  })
  for (const r of rows) {
    assert.equal(r.gc_overlap_us, 4000)
    assert.equal(r.tail_gc, 1)
    assert.equal(r.tail_main_below_half, 1)
  }
})
