// Only inspect aggregate load before opening a condition. Never resample a pair.
import { cpus, loadavg } from 'node:os'
import { setTimeout as sampleInterval } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
function snapshot() {
  let busy = 0,
    idle = 0
  for (const { times: t } of cpus()) {
    busy += t.user + t.nice + t.sys + t.irq
    idle += t.idle
  }
  return { busy, idle, at: new Date().toISOString() }
}
function concurrent() {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,pcpu=,comm='], { encoding: 'utf8' })
    .trim()
    .split('\n')
  return rows.filter((row) => {
    const [, pid, cpu, exe] = row.match(/^\s*(\d+)\s+([\d.]+)\s+(.+)$/) ?? []
    return (
      Number(pid) !== process.pid &&
      Number(cpu) >= 20 &&
      /(^|\/)(node|tsgo|esbuild|tsc|clang|swift-frontend|rustc|bun)$/.test(exe)
    )
  }).length
}
export function quiet(w) {
  return (
    w.ticks.length === 5 &&
    w.ticks.every((t) => t.idle >= 0.7) &&
    w.load[0] <= w.cores &&
    w.concurrent === 0
  )
}
export async function sample() {
  const ticks = []
  let prev = snapshot()
  const started = prev.at
  for (let i = 0; i < 5; i++) {
    await sampleInterval(1000)
    const next = snapshot()
    const total = next.idle + next.busy - prev.idle - prev.busy
    ticks.push({ at: next.at, idle: (next.idle - prev.idle) / total, total })
    prev = next
  }
  return { started, ticks, cores: cpus().length, load: loadavg(), concurrent: concurrent() }
}
if (import.meta.main) {
  const w = await sample()
  console.log(JSON.stringify({ ...w, quiet: quiet(w) }))
}
