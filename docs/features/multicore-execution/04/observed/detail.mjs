// Offline joins. Retain all measured rounds. No engine timing occurs here.
import assert from 'node:assert/strict'
import { fields, quantile, sum, sumTimes } from './metrics.mjs'

// Preserve actual 100-tick windows. Their duration uses the outer timestamps,
// not a sum of tick readings quantized by the browser clock.
export function webWindows({ slot, pair }) {
  assert.equal(slot.host, 'web')
  return [...slot.order].flatMap((side, position) => {
    const a = pair[side]
    assert.equal(a.elapsed.length, 500)
    assert.equal(a.blocks.length, 5)
    return a.blocks.map((mean, i) => {
      const ticks = a.elapsed.slice(i * 100, (i + 1) * 100)
      return {
        ...fields(slot),
        side,
        called: a.actual,
        position: position + 1,
        window: i + 1,
        first_tick: i * 100 + 1,
        last_tick: (i + 1) * 100,
        window_us: 100 * mean,
        per_tick_us: mean,
        zero: ticks.filter((v) => v === 0).length,
        p50: quantile(ticks, 50),
        p95: quantile(ticks, 95),
      }
    })
  })
}

// Union the overlap, since a long event can span samples and nested pauses.
export function overlap(begin, end, events) {
  let cursor = begin,
    total = 0
  for (const [start, length] of events.toSorted((a, b) => a[0] - b[0])) {
    if (start >= end) break
    const right = Math.min(end, start + length)
    total += Math.max(0, right - Math.max(cursor, start))
    cursor = Math.max(cursor, right)
  }
  return total
}
export function diagnostics(record) {
  if (!record.trace) return []
  return [...record.slot.order].map((side) => {
    const { trace, cfg } = record
    const intervals = trace.spans[side],
      costs = record.pair[side].elapsed
    const high = quantile(costs, 95)
    const cpu = [],
      gc = [],
      tail = []
    for (let i = 0; i < cfg.count; i++) {
      const at = 4 * (i + cfg.warm)
      const [begin, end, user, kernel] = intervals.slice(at, at + 4)
      cpu.push(user + kernel)
      gc.push(1000 * overlap(begin, end, trace.gc))
      if (costs[i] >= high) tail.push(i)
    }
    return {
      ...fields(record.slot),
      side,
      p95: high,
      main_thread_cpu95: quantile(cpu, 95),
      gc_overlap_us: sum(gc),
      gc_samples: gc.filter((t) => t > 0).length,
      tail: tail.length,
      tail_gc: tail.filter((i) => gc[i] > 0).length,
      tail_main_below_half: tail.filter((i) => cpu[i] * 2 < costs[i]).length,
    }
  })
}
function stage(packets, phase) {
  const group = packets.filter((p) => p[5] === phase)
  if (!group.length) return { window_us: 0, entry_us: null, process_us: null, return_us: null }
  assert.equal(group.length, 4)
  const max = (fn) => Math.max(...group.map(fn))
  const issue = Math.min(...group.map((p) => p[10]))
  // Signed cross-thread differences intentionally retain any clock skew.
  return {
    window_us: max((p) => p[15]) - issue,
    entry_us: max((p) => p[12] - p[11]),
    process_us: max((p) => p[13] - p[12]),
    return_us: max((p) => p[14] - p[13]),
  }
}
export function villageTrace(record) {
  if (record.slot.id !== 'worldProfile-100-4' || record.slot.role !== 'trace') return []
  const { A, B } = record.pair
  return B.timing.map((t, i) => {
    const run = stage(t.packets, 'run'),
      finish = stage(t.packets, 'finish'),
      save = stage(t.packets, 'checkpoint')
    return {
      ...fields(record.slot),
      round: i + 1,
      tick: B.ticks[record.cfg.warm + i],
      commit: B.commits[record.cfg.warm + i],
      a_us: A.elapsed[i],
      b_us: B.elapsed[i],
      front_us: t.front,
      reply_us: t.untilReply,
      commit_us: t.commit,
      host_us: t.host,
      checkpoint_us: save.window_us,
      run_us: run.window_us,
      entry_max_us: run.entry_us,
      work_max_us: run.process_us,
      return_max_us: run.return_us,
      finish_us: finish.window_us,
      sent_bytes: sum(t.packets.map((p) => p[7])),
      received_bytes: sum(t.packets.map((p) => p[8])),
      managed_bytes: t.managed,
    }
  })
}
export function worldCosts(record) {
  if (record.slot.id !== 'worldProfile-100-4') return []
  return [...record.slot.order].map((side) => {
    const a = record.pair[side]
    const phases = { checkpoint: 0, run: 0, finish: 0 }
    let sent = 0,
      received = 0
    for (const t of a.timing) {
      for (const p of t.packets) {
        sent += p[7]
        received += p[8]
      }
      if (t.packets.length)
        for (const name of Object.keys(phases)) phases[name] += stage(t.packets, name).window_us
    }
    const total = sumTimes(a.elapsed)
    return {
      ...fields(record.slot),
      side,
      called: a.actual,
      total_us: total,
      round_21_us: a.elapsed[20],
      round_85_us: a.elapsed[84],
      round_share: (a.elapsed[20] + a.elapsed[84]) / total,
      host_us: sum(a.timing.map((t) => t.host)),
      front_us: sum(a.timing.map((t) => t.front)),
      reply_us: sum(a.timing.map((t) => t.untilReply)),
      commit_us: sum(a.timing.map((t) => t.commit)),
      checkpoint_us: phases.checkpoint,
      run_us: phases.run,
      finish_us: phases.finish,
      sent_bytes: sent,
      received_bytes: received,
      peak_bytes: a.stopped.high,
    }
  })
}
