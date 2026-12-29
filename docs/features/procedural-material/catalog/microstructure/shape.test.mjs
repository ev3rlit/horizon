import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statistics, joinQuadrants, spatialFit } from './shape.mjs'
import { calibratedEnergy } from './calibrate.mjs'

test('assemble the original neighbourhood at every quadrant edge', () => {
  const joined = joinQuadrants(
    Float64Array.from([1, 2, 5, 6, 3, 4, 7, 8, 9, 10, 13, 14, 11, 12, 15, 16]),
    2,
  )
  assert.deepEqual(
    [...joined],
    Array.from({ length: 16 }, (_, i) => i + 1),
  )
  assert.throws(() => joinQuadrants(joined, 1))
})

test('direction and intervals of height mixtures agree with direct measurement', () => {
  const width = 128,
    extentM = [4, 2]
  const wave = Float64Array.from({ length: width ** 2 }, (_, i) =>
    Math.sin(((i % width) * 2 * Math.PI) / 16),
  )
  const along = wave.map((_, i) => Math.cos(Math.floor(i / width) * 0.102))
  const diagonal = along.map((y, i) => y * wave[i])
  const columns = [wave, along, diagonal]
  const model = statistics(columns, width, extentM)
  const weights = [0.5, -0.1, 0.2]
  const mixed = wave.map((_, i) => 3.5 + columns.reduce((total, c, k) => total + c[i] * weights[k], 0))
  const direct = statistics([mixed], width, extentM)([1])
  const fit = spatialFit(columns, { width, extentM, heightM: mixed })
  for (const [i, v] of model(weights).entries()) assert.ok(Math.abs(v - direct[i]) < 1e-10)
  assert.ok(fit(weights) < 1e-10)
  assert.ok(fit([0, 1, 0]) > 0.25)
  assert.equal(model([1, 0, 0])[0], 1)
  assert.equal(model([0, 1, 0])[0], -1)
  assert.ok(model([0, 0, 0]).every(Number.isFinite))
})

test('anchor local changes at the full-grid energy, leaving unseen bands fixed', () => {
  const baseline = [0.25, 0.5, 0, 0.03125]
  const real = [0.125, 0.75, 0.375, 0, 1.5]
  assert.deepEqual(calibratedEnergy(baseline, baseline, real), real)
  assert.deepEqual(calibratedEnergy([0.5, 1, 0.125, 0], baseline, real), [0.25, 1.5, 0.5, 0, 1.5])
  assert.throws(() => calibratedEnergy([1], [1, 2], [0.125]))
})
