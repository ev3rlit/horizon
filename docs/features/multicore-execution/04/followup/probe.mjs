// A/A only. Read thread CPU outside the original start/end timestamps. Record
// both rolling clocks, including warmups, then join GC events offline.
import { PerformanceObserver } from 'node:perf_hooks'
import { cpus, loadavg } from 'node:os'
import assert from 'node:assert/strict'
import { setImmediate as yieldTurn } from 'node:timers/promises'

function state() {
  const ticks = { busy: 0, idle: 0 }
  for (const { times } of cpus()) {
    ticks.busy += times.user + times.nice + times.sys + times.irq
    ticks.idle += times.idle
  }
  const {
    userCPUTime,
    systemCPUTime,
    voluntaryContextSwitches,
    involuntaryContextSwitches,
    majorPageFault,
    minorPageFault,
  } = process.resourceUsage()
  return {
    ms: performance.now(),
    load: loadavg(),
    ticks,
    userCPUTime,
    systemCPUTime,
    voluntaryContextSwitches,
    involuntaryContextSwitches,
    majorPageFault,
    minorPageFault,
  }
}
export async function diagnose(run, order, t) {
  const n = t.cfg.warm + t.cfg.count
  const arms = {},
    gc = []
  const spans = { A: new Float64Array(n * 4), B: new Float64Array(n * 4) }
  const trace = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) gc.push([e.startTime, e.duration, e.detail.kind, e.detail.flags])
  })
  let slot, at
  globalThis.aaProbe = {
    open(label, actual) {
      assert(!slot && !arms[label] && actual === t.same)
      slot = label
      at = 0
      arms[label] = { actual, start: state() }
    },
    mark(begin, end, before) {
      const delta = process.threadCpuUsage(before)
      const values = spans[slot]
      values[at++] = begin
      values[at++] = end
      values[at++] = delta.user
      values[at++] = delta.system
    },
    close() {
      arms[slot].end = state()
      assert.equal(at, 4 * n)
      slot = undefined
    },
  }
  trace.observe({ entryTypes: ['gc'] })
  try {
    const result = await run(order)
    await yieldTurn()
    await yieldTurn()
    for (const label of 'AB') {
      const values = spans[label]
      arms[label].spans = Array.from({ length: n }, (_, i) =>
        Array.from(values.subarray(4 * i, 4 * i + 4)),
      )
    }
    return { ...result, diagnostics: { arms, gc } }
  } finally {
    trace.disconnect()
    delete globalThis.aaProbe
  }
}
