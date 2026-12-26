import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { aggregate, reviewCapture } from './trials'
import type { Result } from './series'
import { distribution, type CostSummary } from './stats'

const metrics = distribution([1, 2, 3])
const run = (id: string, p95: number, valid = 240) => {
  const summary: CostSummary = {
    pass: valid >= 234,
    halves: [120, valid - 120],
    missing: { range: 240 - valid },
    gpu: valid ? { ...metrics, n: valid, p95 } : null,
    prepare: metrics,
    submit: metrics,
    idle: metrics,
    request: metrics,
    interval: metrics,
    upload: metrics,
    peakBytes: 500,
    worst: 91,
    rates: { pass: true, stats: [] },
    passTimes: [],
  }
  return { id, summary }
}

test('compare five per-run quantiles and reject partial, duplicate and unqualified data', () => {
  const runs = [28, 8, 40, 12, 10].map((v, i) => run(String(i), v))
  const result = aggregate(runs, true)
  assert.deepEqual(result.gpu95, { min: 8, median: 12, max: 40, values: [28, 8, 40, 12, 10] })
  assert.equal(result.valid, 1200)
  assert.equal(aggregate(runs, false).gpu95, null)
  assert.throws(() => aggregate(runs.slice(1), true), /five/)
  assert.throws(() => aggregate([...runs.slice(1), runs[1]], true), /five/)
  runs[3] = run('3', 40, 233)
  assert.equal(aggregate(runs, true).gpu95, null)
  runs[3] = run('3', 40, 0)
  assert.equal(aggregate(runs, true).valid, 960)
  assert.equal(aggregate(runs, true).gpu95, null)
  runs[3].summary.missing = {}
  assert.throws(() => aggregate(runs, true), /Unclassified/)
})

test('pixel diagnostics must preserve the real frame order, contact, adapter and build', () => {
  const file = new URL(
    '../../../docs/features/graphics/v1/measurements/webgl2-720-native-baseline.json.gz',
    import.meta.url,
  )
  const { input, capture } = JSON.parse(gunzipSync(readFileSync(file)).toString()) as {
    input: string
    capture: Result
  }
  const job = { api: 'webgl2', height: 720, mode: 'native', version: 'baseline', input } as const
  const ref = reviewCapture(job, capture)
  assert.equal(ref.pixels.length, 240)
  const corrupt = (patch: Partial<typeof ref>) =>
    reviewCapture(job, { ...capture, data: { ...ref, ...patch } })
  assert.throws(() => corrupt({ pixels: ref.pixels.slice().reverse() }), /reference/)
  assert.throws(() => corrupt({ contact: 0 }), /reference/)
  assert.throws(() => reviewCapture({ ...job, mode: 'taa' }, capture), /reference/)
  assert.throws(
    () =>
      reviewCapture({ ...job, version: 'bounds' }, { ...capture, data: { ...ref, version: 'bounds' } }),
    /reference/,
  )
  assert.throws(
    () =>
      reviewCapture(job, {
        ...capture,
        gpu: { ...capture.gpu, adapter: { ...capture.gpu.adapter, fallback: true } },
      }),
    /reference/,
  )
})
