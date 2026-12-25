import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeTerrain, flowArea, type AnalysisGrid } from '../packages/engine/src/index'

function grid(side: number, spacing: number, height: (x: number, z: number) => number): AnalysisGrid {
  return {
    side,
    spacing,
    heights: Float32Array.from({ length: side * side }, (_, i) =>
      height((i % side) * spacing, Math.floor(i / side) * spacing),
    ),
  }
}

test('A flat surface has no aspect or artificial runoff, even at the grid edge', () => {
  const input = grid(3, 5, () => 27)
  const a = analyzeTerrain(input, -90)
  assert.strictEqual(a.heights, input.heights)
  assert.equal(a.heading, 270)
  assert.ok(a.heights.every((v) => v === 27))
  for (const field of [a.slope, a.laplacian, a.exposure]) assert.ok(field.every((v) => v === 0))
  for (const field of [a.downstream, a.aspect]) assert.ok(field.every((v) => v === -1))
  assert.ok(a.accumulation.every((v) => v === 1))
})

test('Metric plane gradients hold at corners and interior, with north at -Z', () => {
  for (const spacing of [0.25, 32])
    for (const [dx, dz, descent] of [
      [1, 0, 270],
      [-1, 0, 90],
      [0, 1, 0],
      [0, -1, 180],
      [-1, 1, 45],
    ]) {
      const input = grid(5, spacing, (x, z) => 53 + x * dx + z * dz)
      const uphill = analyzeTerrain(input, descent + 180)
      const downhill = analyzeTerrain(input, descent)
      const gradient = Math.hypot(dx, dz)
      assert.ok(uphill.slope.every((v) => Math.abs(v - (Math.atan(gradient) * 180) / Math.PI) < 1e-5))
      assert.ok(uphill.aspect.every((v) => v === descent))
      assert.ok(uphill.laplacian.every((v) => v === 0))
      assert.ok(
        uphill.exposure.every(
          (v, i) =>
            Math.abs(v - gradient / Math.sqrt(1 + gradient ** 2)) < 1e-6 && v === -downhill.exposure[i],
        ),
      )
      assert.deepEqual(uphill.downstream, downhill.downstream)
      assert.deepEqual(uphill.accumulation, flowArea(input.side, input.heights))
    }
})

test('A quadratic bowl and crest have opposite Laplacians independent of spacing', () => {
  for (const spacing of [0.5, 4]) {
    const bowl = grid(7, spacing, (x, z) => (x - 3 * spacing) ** 2 + (z - 3 * spacing) ** 2)
    const a = analyzeTerrain(bowl, 0)
    const b = analyzeTerrain({ ...bowl, heights: bowl.heights.map((h) => -h) }, 90)
    assert.equal(a.laplacian[24], 4)
    assert.equal(b.laplacian[24], -4)
    assert.equal(a.downstream[24], -1)
    assert.equal(a.accumulation[24], 49)
    assert.equal(b.accumulation[24], 1)
    assert.equal(a.downstream[16], 24)
  }
})

test('Each cell contributes exactly once along a strictly downhill D8 path', () => {
  const input = grid(19, 1, (x, z) => (x * x + z * 23 + x * z) % 17)
  const before = input.heights.slice()
  const { side, downstream, heights, accumulation } = analyzeTerrain(input, 270)
  // Independent reference: trace every source to its sink instead of using a queue.
  const traced = new Uint32Array(heights.length)
  let terminalArea = 0
  for (let i = 0; i < heights.length; i++) {
    const j = downstream[i]
    if (j === -1) terminalArea += accumulation[i]
    else {
      assert.ok(heights[j] < heights[i])
      assert.ok(Math.abs((j % side) - (i % side)) <= 1)
      assert.ok(Math.abs(Math.floor(j / side) - Math.floor(i / side)) <= 1)
    }
    for (let k = i; k >= 0; k = downstream[k]) {
      assert.ok(traced[k] < heights.length)
      traced[k]++
    }
  }
  assert.equal(terminalArea, heights.length)
  assert.deepEqual(traced, accumulation)
  assert.deepEqual(heights, before)
})

test('Analysis rejects invalid geometry, non-finite elevations and directions', () => {
  const input = grid(2, 1, () => 0)
  for (const spacing of [0, -1, NaN, Infinity])
    assert.throws(() => analyzeTerrain({ ...input, spacing }, 0), RangeError)
  for (const side of [0, 1, 2.5, 3])
    assert.throws(() => analyzeTerrain({ ...input, side }, 0), RangeError)
  assert.throws(() => analyzeTerrain(input, Infinity), RangeError)
  input.heights[3] = NaN
  assert.throws(() => analyzeTerrain(input, 0), RangeError)
})
