import assert from 'node:assert/strict'
import { quantile as q, stable } from './study.mjs'
import { sum } from '../metrics.mjs'

// Same clock as the GC observer, in ms. Clip and union instead of double
// counting nested events. Overlap alone cannot identify the cause of a stall.
export function overlap(begin, end, gc) {
  let cursor = begin,
    covered = 0
  for (const [start, duration] of gc) {
    if (start >= end) break
    const stop = Math.min(end, start + duration)
    covered += Math.max(0, stop - Math.max(cursor, start))
    cursor = Math.max(cursor, stop)
  }
  return covered * 1000
}
export function detail(p, side, cfg) {
  const { start, end, spans } = p.diagnostics.arms[side]
  const gc = p.diagnostics.gc.slice().sort((a, b) => a[0] - b[0])
  const elapsed = p[side].elapsed
  const boundary = q(elapsed, 0.95)
  const samples = spans.slice(cfg.warm).map(([begin, finish, user, system], i) => {
    const time = elapsed[i],
      cpu = user + system
    return { i: i + 1, time, cpu, covered: overlap(begin, finish, gc) }
  })
  const tail = samples.filter((r) => r.time >= boundary)
  const low = (r) => r.cpu < r.time / 2
  const hit = (r) => r.covered > 0
  const cpuTicks = end.ticks.busy - start.ticks.busy
  const all = cpuTicks + (end.ticks.idle - start.ticks.idle)
  const processMs =
    (end.userCPUTime - start.userCPUTime + end.systemCPUTime - start.systemCPUTime) / 1000
  const rank = tail.find((r) => r.time === boundary)
  return {
    side,
    n: samples.length,
    p95_us: boundary,
    rank_tick: rank.i,
    rank_cpu_us: rank.cpu,
    rank_gc_us: rank.covered,
    slow: tail.length,
    slow_gc: tail.filter(hit).length,
    slow_half_gc: tail.filter((r) => r.covered >= r.time / 2).length,
    slow_low_cpu: tail.filter(low).length,
    slow_both: tail.filter((r) => hit(r) && low(r)).length,
    all_gc: samples.filter(hit).length,
    all_low_cpu: samples.filter(low).length,
    cpu_p95_us: q(
      samples.map((r) => r.cpu),
      0.95,
    ),
    gc_us: sum(samples.map((r) => r.covered)),
    involuntary: end.involuntaryContextSwitches - start.involuntaryContextSwitches,
    arm_cpu_ms: processMs,
    arm_busy_ms: cpuTicks,
    arm_all_ms: all,
    arm_other_fraction: all > 0 ? (cpuTicks - processMs) / all : null,
    arm_ms: end.ms - start.ms,
  }
}
export function pairRow(p) {
  const a = p.A.elapsed,
    b = p.B.elapsed
  const a95 = q(a, 0.95),
    b95 = q(b, 0.95)
  const ratio = b95 / a95
  return {
    p50_A_us: q(a, 0.5),
    p50_B_us: q(b, 0.5),
    p95_A_us: a95,
    p95_B_us: b95,
    p99_A_us: q(a, 0.99),
    p99_B_us: q(b, 0.99),
    p95_ratio: ratio,
    speed: sum(a) / sum(b),
    load_start: p.point.load[0],
    load_end: p.stopped.load[0],
  }
}
export function aggregate(t, doc) {
  const rows = doc.pairs.map(pairRow)
  const p95 = rows.map((r) => r.p95_ratio)
  const speed = rows.map((r) => r.speed)
  const aa = t.same ? stable(doc.pairs) : null
  const passed = t.same ? aa.within : undefined
  assert(p95.length === 5)
  return {
    mode: doc.mode,
    p50: q(
      rows.map((r) => r.p50_B_us / r.p50_A_us),
      0.5,
    ),
    p95_min: Math.min(...p95),
    p95: q(p95, 0.5),
    p95_max: Math.max(...p95),
    p99: q(
      rows.map((r) => r.p99_B_us / r.p99_A_us),
      0.5,
    ),
    speed_min: Math.min(...speed),
    speed: q(speed, 0.5),
    speed_max: Math.max(...speed),
    within: passed,
    wins_latency: p95.filter((x) => x < 1).length,
    wins_speed: speed.filter((x) => x > 1).length,
  }
}
