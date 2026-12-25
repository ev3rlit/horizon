import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chart, mapSource, relief } from '../examples/studio/app/topography'
import { mapCell, describeCell, drainageLine } from '../examples/studio/app/analysis-map'
import { finishRows } from '../src/engine/drainage'

test('Switching diagnostic layers reuses the map samples and preserves relief pixels', () => {
  const side = 8
  let visits = 0
  const terrain = {
    level: 0,
    bed: (x: number, z: number) => {
      visits++
      return x * x + z
    },
  }
  const frame = chart(0, 0, 8)
  const paint = mapSource(terrain, frame, side)
  const pixels = new Uint8ClampedArray(side * side * 4)
  finishRows(paint(pixels, 'relief', 0))
  const before = pixels.slice()
  const fields = finishRows(paint(pixels, 'slope', 0))!
  const copies = new Set<string>([before.join(), pixels.join()])
  for (const layer of ['aspect', 'laplacian', 'accumulation', 'exposure'] as const) {
    assert.strictEqual(finishRows(paint(pixels, layer, 0)), fields)
    assert.ok(pixels.every((v, i) => i % 4 !== 3 || v === 255))
    copies.add(pixels.join())
  }
  assert.equal(copies.size, 6)
  const reversed = finishRows(paint(pixels, 'exposure', 180))!
  assert.strictEqual(reversed.heights, fields.heights)
  assert.strictEqual(reversed.downstream, fields.downstream)
  assert.strictEqual(reversed.accumulation, fields.accumulation)
  assert.notStrictEqual(reversed.exposure, fields.exposure)
  assert.ok(reversed.exposure.every((v, i) => v === -fields.exposure[i]))
  finishRows(paint(pixels, 'relief', 180))
  assert.deepEqual(pixels, before)
  assert.equal(visits, side * side)
  finishRows(relief(terrain, frame, side, pixels))
  assert.deepEqual(pixels, before)
})

test('A cancelled sample pass cannot publish a partially filled map', () => {
  const pixels = new Uint8ClampedArray(3 * 3 * 4)
  const paint = mapSource({ level: undefined, bed: (x, z) => x + z }, chart(0, 0, 6), 3)
  const pending = paint(pixels, 'accumulation', 0)
  pending.next()
  pending.return(undefined)
  const fields = finishRows(paint(pixels, 'accumulation', 0))!
  assert.deepEqual([...fields.heights], [-4, -2, 0, -2, 0, 2, 0, 2, 4])
  assert.equal(mapCell(3, 0, 0), 0)
  assert.equal(mapCell(3, 1, 1), 8)
  assert.equal(mapCell(3, 0.5, 0.5), 4)
  assert.equal(mapCell(3, -0.1, 0), undefined)
  assert.equal(drainageLine(fields, 8), '2.5,2.5 1.5,1.5 0.5,0.5')
  assert.equal(describeCell(fields, 'accumulation', 0), '9셀 · 36.0 m²')
  assert.equal(describeCell(fields, 'aspect', 4), '315°')
})
