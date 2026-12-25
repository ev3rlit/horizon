import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cloudShape } from '../../../src/three/weather'
import { waterGrid } from '../../../src/three/water-grid'

test('Water uses only wet triangles, preserves their winding and samples the shared bed', () => {
  const grid = {
    positions: new Float32Array([-1, 3, -3, 3, 4, -3, -1, 0, 2, 3, -1, 2]),
    indices: new Uint32Array([0, 2, 1, 1, 2, 3]),
  }
  const water = waterGrid(grid, 0)
  const bed = water.getAttribute('bedHeight'),
    p = water.getAttribute('position')
  assert.deepEqual([...water.index!.array], [0, 1, 2])
  assert.deepEqual([...bed.array], [4, 0, -1])
  assert.deepEqual([...p.array], [3, 3, 0, -1, -2, 0, 3, -2, 0])
  for (let i = 0; i < 3; i++) {
    const k = grid.indices[i + 3]
    assert.equal(p.getX(i), grid.positions[k * 3])
    assert.equal(-p.getY(i), grid.positions[k * 3 + 2])
    assert.equal(bed.getX(i), grid.positions[k * 3 + 1])
  }
  assert.equal(waterGrid(grid, -1).index!.count, 0)
  const full = waterGrid(grid, 5)
  assert.equal(full.index!.count, 6)
  assert.equal(full.getAttribute('position').count, 4)
})
test('Cloud lookup retains its density range, wraps all three axes and reproduces on reload', () => {
  const values = cloudShape(),
    side = 64
  assert.deepEqual(cloudShape(), values)
  assert.equal(values.byteLength, side ** 3)
  const sum = values.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum / values.length - 127.5) < 16)
  for (const stride of [1, side, side * side]) {
    let seam = 0,
      n = 0
    for (let i = 0; i < values.length; i++)
      if (Math.floor(i / stride) % side === 0) {
        seam += Math.abs(values[i] - values[i + stride * (side - 1)])
        n++
      }
    assert.ok(seam / n < 15, 'a tile seam drifted')
  }
})
