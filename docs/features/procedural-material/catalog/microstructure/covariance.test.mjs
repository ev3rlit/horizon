import assert from 'node:assert/strict'
import { test } from 'node:test'
import { correlationModel } from './covariance.mjs'

test('a signed physical step preserves the covariance of the actual layer sum', () => {
  const paint = [0.6, 0.5, 0.8, 0.15, 0.9]
  const axes = [
    [0, 1, 0, 1, 2],
    [-3, 0, 1, 0, 2],
    [0.04, -0.02, 0.1, 0, 0.2],
    [1, 0, 0, 1, 0],
  ]
  const weights = [0.1, 0.3, 0.02, -0.3]
  const model = correlationModel(paint, axes)
  const values = paint.map((_, i) => weights.reduce((v, w, j) => v + w * axes[j][i], 40))
  const mean = (a) => a.reduce((x, y) => x + y) / a.length
  const average = mean(values),
    roughness = mean(paint)
  let xy = 0,
    xx = 0,
    yy = 0
  for (const [i, t] of values.entries()) {
    const a = t - average,
      b = paint[i] - roughness
    xy += a * b
    xx += a * a
    yy += b * b
  }
  assert.ok(Math.abs(model(weights) - xy / Math.sqrt(xx * yy)) < 1e-12)
  assert.equal(model([0, 0, 0, 0]), null)
  assert.equal(correlationModel([1, 1], [[0, 2]])([1]), null)
  assert.throws(() => model([1, 2, 3]))
})
