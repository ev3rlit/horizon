// Run from the repository root with node --import tsx docs/features/composable-learning/texture-analysis/probe.mjs
// A fixed counterexample for the proposal. No texture assets or material recipes are loaded.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
import * as operation from 'everlight-engine/operation'

function stripe(n, cycles, axis = 'x', offset = 0) {
  const color = Float32Array.from({ length: n * n * 3 }, (_, index) => {
    const i = Math.floor(index / 3)
    const p = axis === 'x' ? i % n : Math.floor(i / n)
    return cycles ? (Math.floor((2 * cycles * (p + offset)) / n) % 2 ? 0.75 : 0.25) : 0.5
  })
  return { width: n, height: n, extentM: [2, 2], color, roughness: new Float32Array(n * n).fill(0.8) }
}

// Only for these square, periodic, greyscale controls. Remove the mean and skip DC.
function measure({ width: n, color, extentM }) {
  const count = n * n
  const values = Float64Array.from({ length: count }, (_, i) => color[3 * i])
  const mean = values.reduce((sum, x) => sum + x, 0) / count
  const complex = new Float64Array(2 * count)
  let sum = 0,
    cross = 0
  for (let i = 0; i < count; i++) {
    const x = values[i] - mean
    complex[2 * i] = x
    sum += x * x
    // A horizontal separation of 0.5 m on the same row, with periodic boundaries.
    const other = i - (i % n) + (((i % n) + n / 4) % n)
    cross += x * (values[other] - mean)
  }
  if (!sum) return { mean, peak: null, axis: null, correlation: null }
  features.createFourier(n).inverse(complex)
  let power = 0,
    best = 0,
    peak = 0,
    axis
  const fold = (k) => Math.min(k, n - k)
  for (let i = 1; i < count; i++) {
    const p = complex[2 * i] ** 2 + complex[2 * i + 1] ** 2
    power += p
    if (p <= best) continue
    best = p
    const x = fold(i % n) / extentM[0]
    const y = fold(Math.floor(i / n)) / extentM[1]
    peak = Math.hypot(x, y)
    axis = x > y ? 'x' : 'y'
  }
  assert.ok(Math.abs(power / count ** 2 - sum / count) < 1e-10)
  return { mean, peak, axis, correlation: cross / sum }
}

function unwrap(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

// Rank comparable scalar observations by absolute error divided by a positive tolerance.
const inputs = {
  rows: z.array(
    z.strictObject({
      key: z.string(),
      reference: z.number(),
      candidate: z.number(),
      tolerance: z.number().positive(),
    }),
  ),
}
const delta = operation.math.subtract(operation.field('candidate'), operation.field('reference'))
const scored = operation.collection.map(
  operation.inputs(inputs).rows,
  operation.fields({
    key: operation.field('key'),
    delta,
    error: operation.math.divide(operation.math.absolute(delta), operation.field('tolerance')),
  }),
)
const failed = operation.collection.filter(scored, operation.compare.above(operation.field('error'), 1))
const sorted = operation.collection.sortBy(failed, operation.collection.desc(operation.field('error')))
const plan = unwrap(operation.compile(operation.collection.limit(sorted, 10), { inputs }))

for (const n of [32, 64, 128, 256]) {
  const ref = stripe(n, 4)
  const coarse = stripe(n, 2)
  const rotated = stripe(n, 4, 'y')
  const a = measure(ref),
    b = measure(coarse),
    c = measure(rotated)
  assert.deepEqual(a, { mean: 0.5, peak: 2, axis: 'x', correlation: 1 })
  assert.deepEqual(b, { mean: 0.5, peak: 1, axis: 'x', correlation: -1 })
  assert.deepEqual(c, { ...a, axis: 'y' })
  const shifted = stripe(n, 4, 'x', n / 16)
  assert.deepEqual(measure(shifted), a)
  assert.deepEqual(measure(stripe(n, 0)), { mean: 0.5, peak: null, axis: null, correlation: null })
  const distances = [ref, coarse, rotated, shifted].map((candidate) => {
    const report = material.compareMaterial(ref, candidate)
    assert.equal(report.diagnostics.colorTV, 0)
    assert.equal(report.status, 'incomplete')
    assert.ok(report.reasons.includes('height.missing'))
    assert.equal(report.emss, null)
    return report.diagnostics.lumaEnergyTV
  })
  // Pin the current block-alignment counterexample, not a target for a future metric.
  assert.deepEqual(distances, [0, 0, 0, 1])
  const rows = [
    { key: 'mean', reference: a.mean, candidate: b.mean, tolerance: 0.01 },
    { key: 'peak', reference: a.peak, candidate: b.peak, tolerance: 0.25 },
    { key: 'correlation', reference: a.correlation, candidate: b.correlation, tolerance: 0.25 },
  ]
  const top = unwrap(operation.execute(plan, { inputs: { rows } }))
  assert.deepEqual(top, [
    { key: 'correlation', delta: -2, error: 8 },
    { key: 'peak', delta: -1, error: 4 },
  ])
  console.log({ side: n, distances, top })
}
