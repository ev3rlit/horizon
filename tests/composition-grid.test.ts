import assert from 'node:assert/strict'
import test from 'node:test'
import { readElevation } from '../packages/engine/src/elevation'
import { linearGrid, monotoneGrid, nearestGrid } from '../packages/engine/src/field/grid'

const samples = Float64Array.of(0, 1, 2, 10, 11, 12)

test('A rectangular x/z grid uses the first axis as the contiguous one and reproduces its nodes', () => {
  for (const read of [nearestGrid, linearGrid, monotoneGrid]) {
    for (const grid of [samples, Float32Array.from(samples)]) {
      for (let z = 0; z < 2; z++)
        for (let x = 0; x < 3; x++) assert.equal(read(grid, 3, 2, x, z), x + 10 * z)
    }
  }
  assert.equal(nearestGrid(samples, 3, 2, 0.499999, 0.5), 10)
  assert.equal(nearestGrid(samples, 3, 2, 1.5, 0.5), 12)
  for (let i = 0; i <= 32; i++)
    for (let j = 0; j <= 16; j++) {
      const x = i / 16,
        z = j / 16
      assert.equal(linearGrid(samples, 3, 2, x, z), x + 10 * z)
    }
})
test('Cubic interpolation is exact inside a plane, respects cliffs and never crosses a cell extremum', () => {
  const columns = 7,
    rows = 9
  const plane = Float64Array.from(
    { length: columns * rows },
    (_, i) => 3 * (i % columns) - 2 * Math.floor(i / columns),
  )
  assert.equal(monotoneGrid(plane, columns, rows, 1.5, 3.125), -1.75)
  const cliffs = Float64Array.from(plane, (x) => (x >= 3 ? 400 : x < -6 ? -100 : x))
  for (const read of [monotoneGrid, linearGrid]) {
    for (let j = 0; j < rows - 1; j++)
      for (let i = 0; i < columns - 1; i++) {
        const k = j * columns + i
        const corners = [cliffs[k], cliffs[k + 1], cliffs[k + columns], cliffs[k + columns + 1]]
        for (let u = 0; u <= 16; u++)
          for (let v = 0; v <= 16; v++) {
            const n = read(cliffs, columns, rows, i + u / 16, j + v / 16)
            assert.ok(n >= Math.min(...corners) && n <= Math.max(...corners))
          }
      }
  }
})
test('Terrain keeps its 32 km frame, clamp policy and independent channel buffer', () => {
  const heights = Float32Array.from({ length: 25 }, (_, i) => (i % 5) * 3 - Math.floor(i / 5) * 2)
  const water = Float32Array.from(heights, (h) => h + 20)
  const grid = { id: 'Hills', heights, side: 5 }
  assert.equal(readElevation(grid, -4000, 1000), 0.25)
  assert.equal(readElevation(grid, -4000, 1000, water), 20.25)
  assert.equal(readElevation(grid, -17000, 19000), -8)
})

test('Finite fields interpolate without creating an infinite secant or losing a very small slope', () => {
  const max = Number.MAX_VALUE
  const grid = Float64Array.of(-max, max, -max, max)
  for (const read of [linearGrid, monotoneGrid]) {
    assert.equal(read(grid, 2, 2, 0, 0), -max)
    assert.equal(read(grid, 2, 2, 0.5, 0.5), 0)
    assert.equal(read(grid, 2, 2, 1, 1), max)
    for (const scale of [1e-220, 1e220]) {
      const slope = Float64Array.of(0, scale, 2 * scale, 3 * scale, 0, scale, 2 * scale, 3 * scale)
      assert.ok(Math.abs(read(slope, 4, 2, 1.25, 0.5) / scale - 1.25) < 1e-14)
    }
  }
})
