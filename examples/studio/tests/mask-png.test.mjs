import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import {
  analyzeTerrain,
  analysisRegion,
  sampleTerrainGrid,
} from '../../../packages/engine/src/analysis.ts'
import { maskImages, maskLayout } from '../scripts/mask-png.mjs'

function decode(bytes) {
  const info = PNG.sync.read(bytes, { skipRescale: true })
  assert.equal(info.depth, 16)
  assert.equal(info.colorType, 0)
  assert.ok(info.data instanceof Uint16Array)
  return Array.from(info.data.filter((_, i) => i % 4 === 0))
}

test('16-bit masks preserve scalar units, flat aspect and all eight directions', () => {
  const grid = sampleTerrainGrid((x, z) => Math.hypot(x, z) - 4, analysisRegion(0, 0, 3), 3)
  const fields = analyzeTerrain(grid, 71)
  const images = Array.from(maskImages(fields))
  assert.equal(images.length, 7)
  for (const { id, bytes, encoding } of images) {
    const codes = decode(bytes)
    if (id === 'downstream') {
      assert.deepEqual(
        codes.map((k) => encoding.codes[k]),
        ['SE', 'S', 'SW', 'E', 'sink', 'W', 'NE', 'N', 'NW'],
      )
      continue
    }
    for (const [i, code] of codes.entries()) {
      if (id === 'aspect' && i === 4) {
        assert.equal(code, encoding.noData)
        continue
      }
      const expected = id === 'accumulation' ? Math.log2(fields[id][i]) : fields[id][i]
      const decoded = encoding.offset + encoding.step * code
      assert.ok(Math.abs(decoded - expected) <= encoding.step / 2 + 1e-9, id + ' ' + i)
    }
  }
})

test('Constant heights and a two-cell edge produce deterministic masks with no wrapped neighbours', () => {
  const region = analysisRegion(16001, -16007, 2)
  assert.deepEqual(region.point(0, 0), [15998, -16000])
  const flat = sampleTerrainGrid(() => 2, region, 2)
  const first = Array.from(maskImages(analyzeTerrain(flat, 0)))
  assert.deepEqual(first, Array.from(maskImages(analyzeTerrain(flat, 0))))
  for (const { id, bytes, encoding } of first) {
    const codes = decode(bytes)
    if (id === 'heights' || id === 'laplacian') {
      assert.equal(encoding.step, 0)
      assert.ok(codes.every((c) => c === 0))
    }
    if (id === 'aspect') assert.ok(codes.every((c) => c === 65535))
  }
  const slope = sampleTerrainGrid((x, z) => x + z, region, 2)
  const downstream = Array.from(maskImages(analyzeTerrain(slope, 0))).find(
    (image) => image.id === 'downstream',
  )
  assert.deepEqual(decode(downstream.bytes), [0, 7, 1, 8])
  for (const n of [0, 1, 2.2, 2050])
    assert.throws(() => sampleTerrainGrid(() => 0, region, n), RangeError)
})

test('Tile halos, quantization and D8 paths match a monolithic sloping catchment even at diagonal seams', () => {
  const side = 18,
    region = analysisRegion(0, 0, 18)
  const grid = sampleTerrainGrid((x, z) => -x - z + 0.0002 * (x * x - z * z), region, side)
  const fields = analyzeTerrain(grid, 143)
  const whole = new Map(
    Array.from(maskImages(fields), ({ id, bytes, encoding }) => [
      id,
      { encoding, codes: decode(bytes) },
    ]),
  )
  assert.deepEqual(Array.from(maskImages(fields, 1)), Array.from(maskImages(fields)))
  const { interior, stored, halo } = maskLayout(side, 3)
  assert.deepEqual([interior, stored, halo], [6, 8, 1])
  const cells = new Set()
  for (const { id, tile, encoding, bytes } of maskImages(fields, 3)) {
    const expected = whole.get(id)
    assert.deepEqual(encoding, expected.encoding)
    const codes = decode(bytes)
    assert.equal(codes.length, stored * stored)
    const bound = (v) => Math.max(0, Math.min(side - 1, v))
    for (let i = 0; i < codes.length; i++) {
      const x = bound(tile.left + (i % stored) - halo),
        z = bound(tile.top + Math.floor(i / stored) - halo)
      assert.equal(codes[i], expected.codes[z * side + x], id + ' at ' + x + ',' + z)
    }
    cells.add([tile.column, tile.row, id].join('/'))
  }
  assert.equal(cells.size, 9 * 7)
  assert.equal(whole.get('downstream').codes[5 + side * 5], 4)
  assert.equal(fields.downstream[5 + side * 5], 6 + side * 6)
  assert.equal(fields.accumulation.at(-1), side * side)
  for (const t of [0, -1, 1.5, 4, 18, NaN, Infinity])
    assert.throws(() => Array.from(maskImages(fields, t)), RangeError)
})
