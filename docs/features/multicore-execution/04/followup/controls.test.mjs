import test from 'node:test'
import { detail, overlap } from './stats.mjs'
import assert from 'node:assert/strict'
import { tasks, blocked, stable, clockResult, plan, budget, calibration, get } from './study.mjs'
import { original, checkClock, checkPair } from './evidence.mjs'
import { diagnose } from './probe.mjs'
import { quiet } from './window.mjs'

const series = (ratios) => ratios.map((x) => ({ A: { elapsed: [100] }, B: { elapsed: [100 * x] } }))
const pass = { complete: true, pairs: series([1, 1, 0.99, 1.05, 2]) }
const fail = { complete: true, pairs: series([1, 1, 1, 0.95, 1.051]) }
const villages = tasks.find((t) => t.phase === 'P1')
test('require four of five including both boundaries, never just a good median', () => {
  assert(stable(pass.pairs).pass)
  assert(!stable(fail.pairs).pass)
  // Use exactly representable durations on both boundaries. Multiplying a
  // rounded ratio by 100 and dividing again can shift the last bit.
  const lower = { A: { elapsed: [105] }, B: { elapsed: [100] } }
  assert.equal(stable([lower, ...series([1.05, 1.06, 0.95, 1])]).within, 3)
  assert(!stable(pass.pairs.slice(0, 4)).pass)
})
test('P1 needs both village controls, P2 only its own control', () => {
  const sync = tasks.find((t) => t.phase === 'P2' && t.cfg.kind === 'sync')
  const records = { 'sync-10-0@P0': pass, 'worldAuto-10-4-unsupported@P0': fail }
  assert.deepEqual(blocked(sync, records), [])
  assert.equal(blocked(villages, records).length, 1)
  records['worldAuto-10-4-unsupported@P0'] = pass
  assert.deepEqual(blocked(villages, records), [])
  assert.equal(blocked(villages, {}).length, 2)
})
test('clock threshold is conjunctive, including isolation, positive steps and blank p95', () => {
  const c = { secure: true, isolated: true, complete: true, consecutive: [0, 0.25], empty: [0, 0.25] }
  assert(clockResult(c))
  for (const change of [
    { isolated: false },
    { secure: false },
    { empty: [0.251] },
    { consecutive: [0, 0] },
    { consecutive: [0, 5], empty: [0] },
  ])
    assert(!clockResult({ ...c, ...change }))
  const bad = get(calibration)
  bad.empty.pop()
  assert.throws(() => checkClock(bad))
})
test('ledger charges interrupted pairs, cannot charge six per series', () => {
  const records = Object.fromEntries(tasks.map((t) => [t.id + '@' + t.phase, pass]))
  const rows = budget(records)
  assert.equal(
    rows.reduce((n, r) => n + r.added, 0),
    65,
  )
  assert.equal(Math.max(...rows.map((r) => r.total)), 20)
  records['sync-10-0@P0'] = { pairs: [], pending: { number: 1 } }
  assert.equal(budget(records).find((r) => r.id === 'sync-10-0').total, 16)
  records['sync-10-0@P0'] = { ...pass, pending: { number: 6 } }
  assert.throws(() => budget(records))
})
test('a busy interval before setup has no eligibility for a run', () => {
  const w = {
    ticks: Array.from({ length: 5 }, () => ({ idle: 0.7 })),
    cores: 10,
    load: [10],
    concurrent: 0,
  }
  assert(quiet(w))
  assert(!quiet({ ...w, concurrent: 1 }))
  w.ticks[4].idle = 0.69
  assert(!quiet(w))
})
test('use actual A/A arm, chronology and sample boundaries, not just matching hashes', async () => {
  for (const t of tasks.filter((t) => t.same)) {
    const source = original(t).pairs[0]
    // Synthetic clock calls exercise the recorder without a single new engine tick.
    const run = async (order) => {
      const r = { order }
      for (const label of order) {
        globalThis.aaProbe.open(label, t.same)
        const elapsed = []
        for (let i = 0; i < t.cfg.warm + t.cfg.count; i++) {
          const cpu = process.threadCpuUsage()
          const b = performance.now(),
            e = performance.now()
          globalThis.aaProbe.mark(b, e, cpu)
          if (i >= t.cfg.warm) elapsed.push(Math.round((e - b) * 1e6) / 1e3)
        }
        globalThis.aaProbe.close()
        r[label] = { ...structuredClone(source[t.same]), elapsed, actual: t.same }
      }
      return r
    }
    const p = { ...source, ...(await diagnose(run, 'AB', t)) }
    const check = () => checkPair(t, p, 0, p.point.power)
    check()
    p.B.actual = 'other'
    assert.throws(check)
    p.B.actual = t.same
    p.A.elapsed[0]++
    assert.throws(check)
  }
})
test('every actual 04 arm selected as a witness satisfies the output contract', () => {
  for (const t of tasks.filter((t) => !t.same)) {
    const doc = original(t)
    doc.pairs.forEach((p, i) => checkPair(t, p, i, doc.meta.power))
  }
  assert.deepEqual(plan.order, ['AB', 'BA', 'AB', 'BA', 'AB'])
})

test('clip partially overlapping and nested GC windows to a single sample', () => {
  assert.equal(
    overlap(1, 4, [
      [0, 2],
      [1.5, 0.1],
      [1.5, 1],
      [3, 5],
    ]),
    2500,
  )
  assert.equal(
    overlap(1, 4, [
      [0, 1],
      [4, 5],
    ]),
    0,
  )
})
test('warmups do not affect slow sample or GC counts, and overlapping causes are counted separately', () => {
  const start = {
    ms: 0,
    ticks: { busy: 0, idle: 0 },
    userCPUTime: 0,
    systemCPUTime: 0,
    involuntaryContextSwitches: 0,
  }
  const end = {
    ms: 30,
    ticks: { busy: 40, idle: 260 },
    userCPUTime: 22000,
    systemCPUTime: 1000,
    involuntaryContextSwitches: 3,
  }
  const spans = [
    [0, 1, 400, 500],
    ...Array.from({ length: 18 }, (_, i) => [1 + i, 2 + i, 890, 100]),
    [19, 21, 500, 100],
    [21, 24, 2800, 100],
  ]
  const p = {
    A: { elapsed: [...Array(18).fill(1000), 2000, 3000] },
    diagnostics: {
      arms: { A: { start, end, spans } },
      gc: [
        [0.2, 0.5],
        [19, 1.2],
        [19.8, 0.2],
      ],
    },
  }
  const r = detail(p, 'A', { warm: 1, count: 20 })
  assert.deepEqual(
    [r.rank_tick, r.p95_us, r.slow, r.slow_gc, r.slow_half_gc, r.slow_low_cpu, r.slow_both],
    [19, 2000, 2, 1, 1, 1, 1],
  )
  assert.equal(Math.round(r.gc_us), 1200)
  assert.equal(r.involuntary, 3)
  assert.equal(r.arm_other_fraction, 17 / 300)
})
