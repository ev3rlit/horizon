import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as voxel from '../src/representation/voxel'

const origin = [0, 0, 0] as const
const grid = { origin, size: [2, 1, 1] as const, cellM: 1 }
const ray = { origin: [-1, 0.5, 0.5] as const, direction: [2, 0, 0] as const }

test('R5 independent extinction integrates true clipped path length and preserves unobserved support', () => {
  const fog = voxel.block({ ...grid, density: [Math.LN2, Math.LN2] })
  const bytes = voxel.encode(fog)
  assert.deepEqual(voxel.decode(bytes), fog)
  assert.ok(Math.abs(voxel.integrate(fog, ray).transmission! - 0.25) < 1e-7)
  assert.ok(Math.abs(voxel.integrate(fog, ray, 2).transmission! - 0.5) < 1e-7)
  assert.ok(
    Math.abs(
      voxel.integrate(fog, { origin: [1, 0.5, 0.5], direction: [-1, 0, 0] }).transmission! - 0.5,
    ) < 1e-7,
  )
  assert.equal(voxel.integrate(fog, { ...ray, origin: [-1, 1, 0] }).transmission, 1)
  const incomplete = voxel.block({
    ...grid,
    states: [voxel.unknown, voxel.unavailable],
    density: [0, 0],
  })
  assert.deepEqual(voxel.integrate(incomplete, ray), {
    transmission: null,
    opticalDepth: null,
    visited: 2,
    unmeasuredM: 1,
    missingM: 1,
  })
  assert.equal(voxel.integrate(incomplete, ray, 1).transmission, 1)
  bytes[bytes.length - 1] ^= 1
  assert.throws(() => voxel.decode(bytes))
  assert.throws(() => voxel.decode(bytes.subarray(0, 12)))
})

test('R5 occupancy never implies full occlusion or a density and retains unsurveyed cells', () => {
  const b = voxel.block({ ...grid, states: [voxel.occupied, voxel.unknown] })
  assert.deepEqual(voxel.occupancy(b), {
    state: voxel.occupied,
    empty: 0,
    occupied: 1,
    unknown: 1,
    unavailable: 0,
  })
  assert.equal(voxel.occupancy(b, [1, 0, 0]).state, voxel.unknown)
  assert.deepEqual(voxel.decode(voxel.encode(b)), b)
  assert.throws(() => voxel.integrate(b, ray))
  assert.throws(() => voxel.block({ ...grid, states: [-1, 0] }))
  assert.throws(() => voxel.block({ ...grid, states: [0, 0], density: [2, 0] }))
  assert.throws(() => voxel.block({ ...grid, density: [0, NaN] }))
})

test('R5 field sampling, negative directions and diagonal ties use cell extent in metres', () => {
  const source = {
    space: 'world',
    unit: '1/m',
    origin,
    size: [2, 2, 2] as const,
    step: [2, 2, 2] as const,
    values: [0, 2, 0, 2, 0, 2, 0, 2],
    sampledAt: 1,
    expiresAt: 2,
  }
  const b = voxel.sample(source, { ...grid, size: [2, 2, 2] }, 1)
  assert.deepEqual([...b.density], [0.5, 1.5, 0.5, 1.5, 0.5, 1.5, 0.5, 1.5])
  for (const side of [-1, 1]) {
    const t = side === 1 ? -1 : 3
    const info = voxel.integrate(b, { origin: [t, t, t], direction: [side, side, side] })
    assert.equal(info.visited, 2)
    assert.ok(Math.abs(info.opticalDepth! - 2 * Math.sqrt(3)) < 1e-9)
  }
  assert.throws(() => voxel.sample(source, grid, 3))
  assert.throws(() => voxel.sample({ ...source, unit: 'm' }, grid))
})
test('R5 ray traversal agrees with an independent exhaustive cell interval sum on clipped oblique rays', () => {
  const medium = voxel.block({
    origin: [32000, -1, 3],
    size: [5, 4, 3],
    cellM: 0.125,
    density: Array.from({ length: 60 }, (_, i) => 0.03 * (i + 1)),
  })
  let seed = 4083
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  let worst = 0
  for (let n = 0; n < 512; n++) {
    const input = {
      origin: [32000 + random() - 0.1, -1 + random() - 0.25, 3 + random() - 0.5] as const,
      direction: [2 * random() - 1, 2 * random() - 1, 2 * random() - 1] as const,
    }
    const end = 0.15 + random() * 1.1
    let expected = 0
    const len = Math.hypot(...input.direction)
    for (let i = 0; i < 60; i++) {
      const index = [i % 5, Math.floor(i / 5) % 4, Math.floor(i / 20)]
      let a = 0,
        b = end
      for (let k = 0; k < 3; k++) {
        const min = medium.origin[k] + index[k] * medium.cellM
        const max = min + medium.cellM
        const t0 = ((min - input.origin[k]) * len) / input.direction[k]
        const t1 = ((max - input.origin[k]) * len) / input.direction[k]
        a = Math.max(a, Math.min(t0, t1))
        b = Math.min(b, Math.max(t0, t1))
      }
      expected += Math.max(0, b - a) * medium.density[i]
    }
    worst = Math.max(worst, Math.abs(voxel.integrate(medium, input, end).opticalDepth! - expected))
  }
  assert.ok(worst < 1e-9)
})
