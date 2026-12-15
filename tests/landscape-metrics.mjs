import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

export const positive = (key, value, min = 1, max = 10000) => {
  const v = Number(process.env[key] ?? value)
  assert.ok(Number.isSafeInteger(v) && v >= min && v <= max, key)
  return v
}

export const digest = (data) => createHash('sha256').update(data).digest('hex')
export const round = (v) => +v.toFixed(4)
export function summary(values) {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b)
  if (!sorted.length) return null
  const q = (p) => round(sorted[Math.ceil(p * sorted.length) - 1])
  return {
    n: sorted.length,
    mean: round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: q(1),
  }
}

export function describe(samples, stamps = []) {
  const rows = samples.flatMap((s) => s.records)
  const [interval, cpu, triangles, calls] = [0, 1, 2, 3].map((i) => summary(rows.map((row) => row[i])))
  assert.ok(interval.mean > 0 && calls.p50 > 0 && triangles.p50 > 1000)
  return {
    interval,
    cpu,
    triangles,
    calls,
    gpu: summary(stamps.map((s) => s.elapsed)),
    last: samples.at(-1).last,
  }
}

// Spans overlap across tile GPUs. Describe each label by the union of its
// own intervals within one frame. Never sum these summaries as a frame time.
export function intervals(spans) {
  let end = -Infinity,
    total = 0
  for (const [a, b] of spans.toSorted((left, right) => left[0] - right[0])) {
    assert.ok(a >= 0 && b >= a)
    if (b > end) total += b - Math.max(a, end)
    end = Math.max(end, b)
  }
  return total
}
export function breakdown(stamps) {
  const groups = new Map()
  for (const { spans, labels, elapsed } of stamps) {
    if (!spans || !labels) continue
    assert.equal(spans.length, labels.length)
    assert.ok(spans.every(([a, b]) => a >= 0 && a <= b && b <= elapsed + 0.00001))
    for (const name of new Set(labels)) {
      const samples = groups.get(name) ?? []
      samples.push(intervals(spans.filter((_, i) => labels[i] === name)))
      groups.set(name, samples)
    }
  }
  return Object.fromEntries([...groups].map(([name, times]) => [name, summary(times)]))
}
export function timed(runs, playback = false) {
  const queries = runs.flatMap((r) => r.query ?? [])
  const details = describe(
    runs.map((r) => r.sample),
    queries,
  )
  if (playback) {
    const frames = runs.flatMap((r) => r.sample.records)
    details.fps = round((1000 * frames.length) / frames.reduce((s, r) => s + r[0], 0))
  }
  if (queries.length) {
    details.queries = queries.length
    details.passes = breakdown(queries)
  }
  return details
}
