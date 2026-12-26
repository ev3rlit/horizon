// Synthetic controls only. This test never opens the six B01 trial reports.
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkEdit, decode, errors, rank29, reference } from './compare.mjs'

test('independent cuboid and cap volumes match the two acceptance rows', () => {
  for (const [width, left, right] of [
    [8, 209.322666667, 192],
    [10, 262.362666667, 240],
  ]) {
    const { port, starboard } = reference(width)
    assert.ok(Math.abs(port.volume - left) < 1e-9)
    assert.deepEqual(starboard, { width, y: 2, volume: right })
    assert.equal(port.y, 2.5)
    assert.throws(() => errors({ ...port, width: width + 0.00002 }, port))
    assert.throws(() => errors({ ...port, y: 2.3 }, port))
    assert.throws(() => errors({ ...port, volume: port.volume - 0.00011 }, port))
    assert.throws(() => errors({ ...port, volume: null }, port))
  }
})

test('the pixel test distinguishes the frame bits from the width of each plate', () => {
  const image = { width: 640, height: 360, data: new Uint8Array(640 * 360 * 4) }
  function light(x) {
    for (let row = 175; row < 185; row++)
      image.data.fill(255, 4 * (640 * row + x - 4), 4 * (640 * row + x + 4))
  }
  for (const x of [12, 20, 36, 52, 230, 410]) light(x)
  assert.deepEqual(decode(image), { displayed: 21, width: 8 })
  light(164)
  assert.throws(() => decode(image))
  light(476)
  light(28)
  assert.deepEqual(decode(image), { displayed: 23, width: 10 })
})

test('a correct size cannot hide a stale display, an old selection or the wrong face', () => {
  const edit = { document: 'industrialCrate', call: 'plate', field: 'width', revision: 0, value: 8 }
  const top = ['plate', 'face', '+Y']
  const part = (id, face) => ({
    ...reference(8)[id],
    hit: { instance: id, triangle: 4, revision: 1 },
    selection: { part: id, face },
  })
  const geometry = {
    edit,
    evaluated: 1,
    width: 8,
    port: part('port', ['lift', 'cap', ['border', 'inner', top]]),
    starboard: part('starboard', top),
  }
  const display = { displayed: 1, width: 8 }
  const sample = { revision: 1, display, draw: { frame: 1, submitted: 2, geometry } }
  checkEdit(sample, 1, display)
  assert.throws(() => checkEdit(sample, 1, { ...display, displayed: 3 }))
  geometry.port.hit.revision = 0
  assert.throws(() => checkEdit(sample, 1, display))
  geometry.port.hit.revision = 1
  geometry.port.selection.face = top
  assert.throws(() => checkEdit(sample, 1, display))
})

test('p95 is the second largest of exactly 30 finite edit timings', () => {
  const data = Array.from({ length: 30 }, (_, i) => 30 - i)
  assert.equal(rank29(data), 29)
  assert.throws(() => rank29(data.slice(1)))
  assert.throws(() => rank29([0, ...data]))
  assert.throws(() => rank29(data.with(9, NaN)))
})
