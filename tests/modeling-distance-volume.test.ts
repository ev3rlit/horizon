import assert from 'node:assert/strict'
import test from 'node:test'
import {
  combineDistance,
  distanceSphere,
  evaluateDistance,
  evaluatePlacedDistance,
  readVolume,
  sampleVolume,
  type VolumeSampleOptions,
} from '../packages/engine/src/modeling/volume.js'
import { placed } from '../packages/engine/src/modeling/compile.js'
import type { XYZ } from '../packages/engine/src/modeling/schema.js'

const ball = distanceSphere({ id: 'ball', center: [0, 0, 0], radius: 1 })
const cutter = distanceSphere({ id: 'cutter', center: [1, 0, 0], radius: 1 })
const grid: VolumeSampleOptions = {
  id: 'grid',
  input: 'ball',
  origin: [-1.5, -1.5, -1.5],
  spacing: 0.125,
  count: [25, 25, 25],
  edge: 'reject',
}

test('P4-A: analytic distances, nested CSG, both sources on a tie and strict distance requests', () => {
  assert.deepEqual(
    [0, 1, 2].map((x) => evaluateDistance(ball, [x, 0, 0], true).value),
    [-1, 0, 1],
  )
  const options = { id: 'shape', left: 'ball', right: 'cutter' }
  const union = combineDistance({ ...options, operation: 'union' }, ball, cutter)
  const difference = combineDistance({ ...options, operation: 'difference' }, ball, cutter)
  const xs = [-0.5, 0.5, 1.5]
  assert.deepEqual(
    xs.map((x) => evaluateDistance(union, [x, 0, 0]).value),
    [-0.5, -0.5, -0.5],
  )
  assert.deepEqual(
    xs.map((x) => evaluateDistance(difference, [x, 0, 0]).value),
    [-0.5, 0.5, 0.5],
  )
  assert.deepEqual(evaluateDistance(union, [0.5, 0, 0]), {
    value: -0.5,
    guarantee: 'signOnly',
    sources: ['ball', 'cutter'],
  })
  assert.throws(() => evaluateDistance(union, [0.5, 0, 0], true), /model.distanceAccuracy/)
  const apart = combineDistance(
    { id: 'apart', left: 'shape', right: 'ball', operation: 'difference' },
    union,
    ball,
  )
  assert.equal(evaluateDistance(apart, [1.5, 0, 0]).value, -0.5)
  assert.equal(sampleVolume({ ...grid, input: 'apart' }, apart).guarantee, 'signOnly')
  assert.throws(() => combineDistance({ ...options, operation: 'union' }, cutter, ball), /model.missing/)
  assert.throws(() => distanceSphere({ id: 'bad', center: [0, 0, 0], radius: 0 }), /model.radius/)
  assert.throws(() => evaluateDistance(ball, [NaN, 0, 0]), /model.point/)
  const remote = distanceSphere({ id: 'far', center: [Number.MAX_VALUE, 0, 0], radius: 1 })
  assert.throws(() => evaluateDistance(remote, [-Number.MAX_VALUE, 0, 0]), /model.sample/)
})

test('P4-A: only similarity transforms scale world distances, even under reflection', () => {
  const uniform = placed({ position: [2, 0, 0], scale: [-2, 2, 2], rotation: [0, 0, Math.PI / 2] })
  assert.equal(evaluatePlacedDistance(ball, uniform, [2, 4, 0], true).value, 2)
  const scaled = placed({ scale: [1, 2, 1] })
  assert.equal(evaluatePlacedDistance(ball, scaled, [0, 1.5, 0]).guarantee, 'signOnly')
  assert.throws(() => evaluatePlacedDistance(ball, scaled, [0, 1.5, 0], true), /model.distanceAccuracy/)
  assert.throws(
    () => evaluatePlacedDistance(ball, [1, 0, 0, 0.6, 0.8, 0, 0, 0, 1, 0, 0, 0], [0, 0, 0], true),
    /model.distanceAccuracy/,
  )
  assert.throws(
    () => evaluatePlacedDistance(ball, placed({ scale: [1, 0, 1] }), [0, 0, 0]),
    /model.transform/,
  )
})

test('P4-A: exact lattice reads, tetrahedral barycentrics, X-major addresses and closed domain', () => {
  const volume = sampleVolume(grid, ball)
  assert.equal(volume.space, 'local')
  assert.equal(volume.unit, 'm')
  assert.equal(volume.byteLength, 25 ** 3 * 8)
  assert.equal(volume.interpolation, 'tetra6')
  assert.equal(readVolume(volume, [0, 0, 0]), -1)
  assert.equal(readVolume(volume, [1, 0, 0]), 0)
  assert.equal(readVolume(volume, [1.5, 1.5, 1.5]), volume.at(25 ** 3 - 1))
  assert.throws(() => readVolume(volume, [2, 0, 0]), /model.bounds/)
  assert.throws(() => volume.at(25 ** 3), /model.bounds/)
  const sample = sampleVolume({ ...grid, origin: [0.1, 0.2, 0.3], count: [6, 3, 4], spacing: 0.1 }, ball)
  for (let k = 0; k < 4; k++)
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 6; i++) {
        const p: XYZ = [0.1 + 0.1 * i, 0.2 + 0.1 * j, 0.3 + 0.1 * k]
        assert.equal(readVolume(sample, p), Math.hypot(...p) - 1)
        assert.equal(sample.at(i + 6 * (j + 3 * k)), readVolume(sample, p))
      }
  const tiny = sampleVolume({ ...grid, origin: [0, 0, 0], count: [2, 2, 2], spacing: 1 }, ball)
  // z > x > y, chain 000, 001, 101, 111. A trilinear sampler gives a different answer.
  const expected = (-1 + 0 + Math.sqrt(2) - 1 + Math.sqrt(3) - 1) / 4
  assert.ok(Math.abs(readVolume(tiny, [0.5, 0.25, 0.75]) - expected) < 1e-15)
})

test('P4-A: invalid or unaffordable grids fail before allocating a partial candidate', () => {
  for (const count of [
    [0, 2, 2],
    [2, 1.5, 3],
    [2, 3, 2 ** 52],
  ] as const)
    assert.throws(() => sampleVolume({ ...grid, count }, ball), /model.(count|limit)/)
  assert.throws(() => sampleVolume({ ...grid, origin: [1e16, 0, 0] }, ball), /model.spacing/)
  assert.throws(() => sampleVolume({ ...grid, spacing: Infinity }, ball), /model.spacing/)
  assert.throws(() => sampleVolume(grid, ball, { maxBytes: 25 ** 3 * 8 - 1 }), /model.limit/)
  assert.throws(() => sampleVolume(grid, ball, { maxSamples: 25 ** 3 - 1 }), /model.limit/)
})
