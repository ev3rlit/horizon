/** Fixed design for the independent 04 cohorts. The run index rotates routes, never input. */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpus, freemem, release, totalmem } from 'node:os'
import { readFileSync } from 'node:fs'

export function median(values: number[]) {
  assert(values.length && values.every(Number.isFinite))
  const sorted = values.toSorted((a, b) => a - b)
  return (sorted[Math.floor(values.length / 2)] + sorted[Math.floor((values.length - 1) / 2)]) / 2
}
/** Counterbalancing control only. Pick the block length from the training
 * set, before observing any of the held-out calls. */
export function repetitions(typicalMs: number) {
  assert(Number.isFinite(typicalMs) && typicalMs >= 0)
  const minimum = typicalMs < 100 ? 9 : typicalMs < 1000 ? 3 : 1
  return Math.max(minimum, Math.min(101, Math.ceil(40 / Math.max(typicalMs, 0.001))))
}
export function time<T>(run: () => T) {
  const t = performance.now()
  const value = run()
  return { ms: performance.now() - t, value }
}
export function shift<T>(rows: readonly T[], i: number) {
  const k = i % rows.length
  return [...rows.slice(k), ...rows.slice(0, k)]
}
export function bytes() {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage()
  return { rss, heapUsed, external, arrayBuffers, maxRSSKiB: process.resourceUsage().maxRSS }
}

export function context<T extends object>(trial: number, spec: T) {
  assert(Number.isSafeInteger(trial) && trial > 0 && trial <= 3)
  const input = { seed: 703, ...spec }
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  const files = execFileSync(
    'git',
    [
      'ls-files',
      'packages/rendering/src/radiance',
      'packages/engine/src/field',
      'packages/rendering/src/representation',
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n')
  return {
    trial,
    session: randomUUID(),
    start: new Date().toISOString(),
    version: process.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    sources: digest(files.map((f) => f + '=' + digest(readFileSync(f, 'utf8'))).join('\n')),
    tool: digest(readFileSync(process.argv[1], 'utf8')),
    input,
    inputHash: digest(JSON.stringify(input)),
    cpu: cpus()[0].model,
    platform: process.platform,
    os: release(),
    physical: totalmem(),
    free: freemem(),
  }
}
