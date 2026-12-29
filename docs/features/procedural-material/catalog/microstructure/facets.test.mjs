import assert from 'node:assert/strict'
import { test } from 'node:test'
import { faceStatistics, paintRuns, regionStatistics } from './facets.mjs'
import { layout } from './layout.mjs'

test('an unpainted or incoherent wall cannot acquire contrived bands', () => {
  const units = (f) =>
    Array.from({ length: 160 }, (_, k) => {
      const row = Math.floor(k / 10),
        y = f(row, k % 10)
      return { row, y, rgb: [y, y, y] }
    })
  assert.equal(
    paintRuns(
      units(() => 0.26),
      16,
    ),
    null,
  )
  assert.equal(
    paintRuns(
      units((row, col) => ((row + col) % 2 ? 0.7 : 0.1)),
      16,
    ),
    null,
  )
  assert.equal(
    paintRuns(
      units((row) => (row === 7 ? 0.7 : 0.1)),
      16,
    ),
    null,
  )
})

test('a painted repeated course is characterized by two swatches and a duty cycle, independent of phase', () => {
  for (const turn of [false, true])
    for (const shift of [0, 3, 8]) {
      const width = turn ? 12 * 24 : 10 * 31
      const height = turn ? 10 * 31 : 12 * 24
      const extentM = turn ? [2.88, 3.1] : [3.1, 2.88]
      const color = new Float32Array(width * height * 3)
      const heightM = new Float32Array(width * height)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const a = (turn ? x : y) + 7
          const row = Math.floor(a / 24)
          const b = ((turn ? y : x) + 3 + 15.5 * row) % 31
          const face = b > 2 && a % 24 > 2
          const paint = (row + shift) % 6 < 3
          const v = face ? (paint ? 0.46 : 0.14) : 0.04
          const i = y * width + x
          color.set([v, v, v], 3 * i)
          heightM[i] = face ? 0.005 : 0
        }
      const grid = { height, width, color, heightM, extentM }
      let profile
      const scan = layout(grid, false, (axis) => {
        profile = faceStatistics(grid, { courses: { widthM: 0.31, heightM: 0.24 } }, axis)
      })
      assert.equal(scan.axis, turn ? 'x' : 'y')
      assert.equal(profile.pieces, 120)
      assert.equal(profile.paint.period, 6)
      assert.equal(profile.paint.width, 3)
      assert.ok(profile.paint.explained > 0.99)
      assert.deepEqual(profile.paint.bright, [0.46, 0.46, 0.46])
      assert.deepEqual(profile.paint.dark, [0.14, 0.14, 0.14])
      assert.ok(!Object.hasOwn(profile.paint, 'offset'))
    }
})

test('zonal colour follows the signed trend only if physical height is available', () => {
  const grid = { height: 64, width: 64, color: new Float32Array(64 * 64 * 3) }
  assert.equal(regionStatistics(grid), null)
  grid.heightM = Float32Array.from({ length: 4096 }, (_, i) => i / 4096)
  for (let i = 0; i < grid.heightM.length; i++) grid.color.fill(1 - grid.heightM[i], i * 3, (i + 1) * 3)
  const region = regionStatistics(grid)
  assert.equal(region.correlation, -1)
  assert.ok(region.low[0] > 0.85 && region.high[0] < 0.15)
  grid.heightM.fill(0.01)
  assert.equal(regionStatistics(grid).correlation, 0)
})
