import assert from 'node:assert/strict'
import { cpus, loadavg, availableParallelism, release, totalmem } from 'node:os'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait, setImmediate as flushTurn } from 'node:timers/promises'
import { PerformanceObserver } from 'node:perf_hooks'
import { baseline, plan, actual } from './schedule.mjs'
import { pressure } from '../../02/measurement/model.mjs'

const env = plan.environment
const run = (cmd, ...args) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 4 * 1024 * 1024,
  }).trim()
export function machine() {
  const { node, os, arch, release: version, cpu, threads, memory } = baseline.machine
  const seen = {
    node: process.version,
    os: process.platform,
    arch: process.arch,
    release: release(),
    cpu: cpus()[0].model,
    threads: availableParallelism(),
    cores: cpus().length,
    memory: totalmem(),
    v8: process.versions.v8,
    args: process.execArgv,
  }
  assert.deepEqual(seen, {
    node,
    os,
    arch,
    release: version,
    cpu,
    threads,
    cores: threads,
    memory,
    v8: '13.6.233.17-node.50',
    args: ['--expose-gc'],
  })
  assert(!process.env.NODE_OPTIONS)
  return seen
}
export const stamp = () => ({
  at: new Date().toISOString(),
  power: run('/usr/bin/pmset', '-g', 'batt').split('\n')[0],
  thermal: run('/usr/bin/pmset', '-g', 'therm'),
})
export function safe(point) {
  assert(Number.isFinite(Date.parse(point.at)))
  assert.equal(point.power, "Now drawing from 'AC Power'")
  assert.equal(
    point.thermal,
    ['thermal warning level', 'performance warning level', 'CPU power status']
      .map((k) => 'Note: No ' + k + ' has been recorded')
      .join('\n'),
  )
}
export function calibrate() {
  // The original B3 timer is performance.now(). The two probes deliberately
  // do not replace it with another clock or drop the first observations.
  const n = env.clockSamples
  const consecutive = new Float64Array(n),
    empty = new Float64Array(n)
  let prev = performance.now()
  for (let i = 0; i < n; i++) {
    const current = performance.now()
    consecutive[i] = Math.round((current - prev) * 1e6)
    prev = current
  }
  for (let i = 0; i < n; i++) {
    const start = performance.now()
    const end = performance.now()
    empty[i] = Math.round((end - start) * 1e6)
  }
  return { consecutive: Array.from(consecutive), empty: Array.from(empty) }
}

function category(path) {
  const exe = path.split('/').at(-1)
  if (/^(node(js)?|bun|deno)$/i.test(exe)) return 'node'
  if (
    /^(tsgo|esbuild|tsc|clang(\+\+)?(-\d+)?|swift(frontend|-frontend|c)?|rustc|cc1(plus)?|ld|ninja|xcodebuild|metal|metalfe|metallib|MTLCompilerService|webpack|vite)$/i.test(
      exe,
    )
  )
    return 'build'
  if (
    /(renderer|gpu process|renderworker|renderd|blender|unrealeditor|unity|WindowServer|WebKit\.GPU|WebKit\.WebContent|^Chrom(e|ium)$|Google Chrome$)/i.test(
      exe,
    )
  )
    return 'render'
}
const columns = 'pid=,ppid=,lstart=,pcpu=,comm='
export function parseProcesses(text) {
  return text
    .trim()
    .split('\n')
    .map((line) => {
      const m = line.match(
        /^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+([\d.]+)\s*(.*)$/,
      )
      assert(m, 'unrecognized process counter format')
      const [, pid, parent, start, cpu, exe] = m
      const birth = new Date(start).getTime()
      assert(Number.isFinite(birth) && Number.isFinite(+cpu))
      return { pid: +pid, parent: +parent, birth, cpu: +cpu, category: category(exe) }
    })
}
export function identify() {
  const [{ pid, birth, parent }] = parseProcesses(
    run('/bin/ps', '-ww', '-p', String(process.pid), '-o', columns),
  )
  assert.equal(pid, process.pid)
  return { pid, birth, parent }
}
// Only aggregate counts go to disk for unrelated processes. Ignore a descendant
// only if its own birth time follows the matching parent in the same snapshot.
export function competition(rows, own) {
  const byPid = new Map(rows.map((p) => [p.pid, p]))
  assert.equal(byPid.size, rows.length)
  const family = new Set()
  for (const { pid, birth } of own) {
    assert.equal(byPid.get(pid)?.birth, birth, 'unexpected process identity')
    family.add(pid)
  }
  for (let changed = true; changed;) {
    changed = false
    for (const p of rows)
      if (!family.has(p.pid) && family.has(p.parent) && p.birth >= byPid.get(p.parent).birth) {
        family.add(p.pid)
        changed = true
      }
  }
  const totals = { node: 0, build: 0, render: 0 }
  for (const p of rows)
    if (!family.has(p.pid) && p.cpu >= env.competingCorePercent && p.category) totals[p.category]++
  return totals
}
function counter() {
  const list = cpus()
  assert.equal(list.length, baseline.machine.threads)
  let busy = 0,
    idle = 0
  for (const { times: t } of list) {
    busy += t.user + t.nice + t.sys + t.irq
    idle += t.idle
  }
  const usage = process.cpuUsage()
  return {
    at: Date.now(),
    ms: performance.now(),
    cores: list.length,
    busy,
    idle,
    user: usage.user,
    system: usage.system,
  }
}
export function delta(start, end) {
  const busyMs = end.busy - start.busy
  return {
    ms: end.ms - start.ms,
    cores: start.cores,
    allMs: busyMs + end.idle - start.idle,
    busyMs,
    ownUs: end.user - start.user + end.system - start.system,
  }
}
export function quiet(w) {
  safe(w.point)
  assert.equal(w.counters.length, env.windowSeconds + 1)
  assert.deepEqual(Object.keys(w.competitors).sort(), ['build', 'node', 'render'])
  assert(Object.values(w.competitors).every((v) => Number.isInteger(v) && v >= 0))
  assert(w.load.length === 3 && w.load.every((x) => Number.isFinite(x) && x >= 0))
  const ticks = w.counters.slice(1).map((end, i) => {
    const a = w.counters[i]
    const d = delta(a, end)
    assert.equal(a.cores, baseline.machine.threads)
    assert.equal(end.cores, a.cores)
    assert(d.ms >= 999 && d.allMs > 0 && d.busyMs >= 0 && end.idle >= a.idle)
    return (end.idle - a.idle) / d.allMs
  })
  return (
    ticks.every((x) => x >= env.minIdle) &&
    w.load[0] <= baseline.machine.threads &&
    Object.values(w.competitors).every((x) => x === 0)
  )
}
export function windowState(windows) {
  let consecutive = 0
  assert(windows.length <= env.maxWindowsPerCheck)
  for (const w of windows) {
    assert(consecutive < env.consecutive, 'extra preflight after passing')
    consecutive = quiet(w) ? consecutive + 1 : 0
  }
  return consecutive === env.consecutive
    ? 'ready'
    : windows.length === env.maxWindowsPerCheck
      ? 'busy'
      : 'wait'
}
export async function preflight(own, record) {
  const windows = []
  while (windowState(windows) === 'wait') {
    const counters = [counter()]
    for (let i = 0; i < env.windowSeconds; i++) {
      await wait(1001)
      counters.push(counter())
    }
    const load = loadavg()
    const competitors = competition(parseProcesses(run('/bin/ps', '-A', '-ww', '-o', columns)), own)
    const w = { counters, load, competitors, point: stamp() }
    record(w)
    windows.push(w)
  }
  return windowState(windows)
}
export function armHealth({ start, end, padded, before, after }) {
  safe(before)
  safe(after)
  const raw = delta(start, end)
  if (raw.ms >= env.minArmWindowMs) assert(!padded)
  const points = padded ? [start, end, padded] : [start, end]
  for (const [i, p] of points.entries()) {
    assert.equal(p.cores, baseline.machine.threads)
    if (
      !['at', 'ms', 'busy', 'idle', 'user', 'system'].every(
        (k) => Number.isFinite(p[k]) && p[k] >= 0 && (!i || p[k] >= points[i - 1][k]),
      )
    )
      return 'unknown'
  }
  return pressure(raw, padded ? delta(start, padded) : undefined)
}
export async function observe(slot, cfg, run, record) {
  const trace = slot.role === 'trace'
  const spans = trace
    ? Object.fromEntries([...slot.order].map((k) => [k, new Float64Array(4 * (cfg.warm + cfg.count))]))
    : null
  let label, offset
  const events = []
  const observer = trace
    ? new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          events.push([e.startTime, e.duration, e.detail.kind, e.detail.flags])
      })
    : null
  const arms = (record.arms = {})
  globalThis.aaProbe = {
    open(side, choice) {
      assert(!label && !arms[side] && actual(slot, side) === choice)
      const before = stamp()
      safe(before)
      label = side
      offset = 0
      arms[side] = { choice, before, start: counter() }
    },
    async close() {
      const end = counter()
      const a = arms[label]
      a.end = end
      if (trace) assert.equal(offset, spans[label].length)
      if (end.ms - a.start.ms < env.minArmWindowMs) {
        await wait(Math.ceil(env.minArmWindowMs - (end.ms - a.start.ms)) + 1)
        a.padded = counter()
      }
      a.after = stamp()
      safe(a.after)
      label = undefined
    },
    async measure(side, arm) {
      const choice = actual(slot, side)
      this.open(side, choice)
      const result = await arm(choice)
      await this.close()
      result.data.actual = choice
      return result
    },
    mark(begin, end, prior) {
      const used = process.threadCpuUsage(prior)
      const a = spans[label]
      a[offset++] = begin
      a[offset++] = end
      a[offset++] = used.user
      a[offset++] = used.system
    },
  }
  try {
    observer?.observe({ entryTypes: ['gc'] })
    record.pair = await run(slot.order)
    if (trace) {
      await flushTurn()
      await flushTurn()
      record.trace = { gc: events, spans: { A: Array.from(spans.A), B: Array.from(spans.B) } }
    }
  } finally {
    observer?.disconnect()
    delete globalThis.aaProbe
  }
}
