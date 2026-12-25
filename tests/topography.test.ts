import assert from 'node:assert/strict'
import test from 'node:test'
import { chart, relief } from '../examples/studio/app/topography'
import { terrainProbe } from '../src/engine/rocks'

test('Inspection resolves both diagonals of a regular grid and reports slope in degrees', () => {
  const grid = { positions: new Float32Array([0, 0, 0, 3, 3, 0, 0, 0, 4, 3, 3, 4]) }
  for (const [x, z] of [
    [0, 0],
    [3, 0],
    [1, 1],
    [2, 3],
    [3, 4],
  ]) {
    const sample = terrainProbe(grid, x, z)
    assert.equal(sample.bed, x)
    assert.equal(sample.span, 5)
    assert.equal(sample.slope, 45)
    assert.deepEqual(sample.vertices[0], x / 3 + z / 4 <= 1 ? [0, 0, 0] : [3, 3, 0])
  }
  assert.throws(() => terrainProbe(grid, NaN, 1), RangeError)
})

test('Map coordinates keep north up, preserve the requested span, and stop at the domain', () => {
  for (const span of [32000, 8000, 2000, 500, 125]) {
    for (const [x, z] of [
      [0, 0],
      [-16000, 16000],
      [50000, -58000],
      [123.25, -0.5],
    ]) {
      const area = chart(x, z, span)
      assert.ok(area.left >= -16000 && area.left + span <= 16000)
      assert.ok(area.top >= -16000 && area.top + span <= 16000)
      assert.deepEqual(area.point(-1, 2), [area.left, area.top + span])
      assert.deepEqual(area.uv(...area.point(0.75, 0.25)), [0.75, 0.25])
    }
  }
  assert.throws(() => chart(0, 0, 0), RangeError)
  assert.throws(() => chart(0, 0, 32200), RangeError)
  assert.throws(() => chart(0, NaN, 125), RangeError)
})

test('Map shading visits cell centres in row slices and distinguishes water from land', () => {
  const samples: number[][] = []
  const bed = (x: number, z: number) => {
    samples.push([x, z])
    return x * 20
  }
  const area = chart(0, 0, 4)
  const terrain = { level: 0, bed, floor: bed, triangles: 4 }
  const rgba = new Uint8ClampedArray(64)
  const paint = relief(terrain, area, 4, rgba)
  paint.next()
  assert.equal(samples.length, 4)
  assert.deepEqual(samples[0], [-1.5, -1.5])
  assert.equal(Array.from(paint).length, 7)
  assert.equal(samples.length, 16)
  assert.deepEqual(samples.at(-1), [1.5, 1.5])
  assert.equal(rgba[3], 255)
  assert.equal(rgba.at(-1), 255)
  assert.ok(rgba[2] > rgba[0] && rgba[2] < rgba[6])
  assert.ok(rgba[9] > rgba[10])
  assert.throws(() => relief(terrain, area, 4, new Uint8ClampedArray(1)).next(), RangeError)
})
