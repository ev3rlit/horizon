import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { gridIndices, topology } from './topology'
import { branchCount, foliageCount, shoots } from './canopy'
import { bands } from './planting'

test('terrain keeps the original triangle winding at shared vertices, seams and row ends', () => {
  assert.deepEqual(
    [...gridIndices(2, 2)],
    [0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4, 3, 4, 6, 4, 7, 6, 4, 5, 7, 5, 8, 7],
  )
  assert.equal(topology.reliefIndices.length, 384 * 384 * 6)
  assert.equal(topology.shadowIndices.length, 72 * 72 * 6)
  assert.equal(new Set(topology.reliefIndices).size, 385 ** 2)
})
test('independent bark UV seams, shoots and flowers reuse vertices only within each mesh', () => {
  const { trunksIndices, leafageIndices, forbsIndices } = topology
  assert.equal(trunksIndices.length, branchCount)
  assert.equal(leafageIndices.length, foliageCount)
  assert.equal(forbsIndices.length, bands[2].vertices)
  assert.equal(new Set(trunksIndices).size, 64 * 26 + 320 * 12)
  assert.equal(new Set(leafageIndices).size, shoots * 4)
  assert.equal(new Set(forbsIndices).size, 4 * 50)
  for (let i = 0; i < branchCount; i++) {
    const trunk = i < 64 * 72
    const id = trunk ? i : i - 64 * 72
    const sides = trunk ? 12 : 5
    const ring = Math.floor(id / (sides * 6))
    const pair = Math.floor(id / 6) % sides
    const k = id % 6,
      dx = +(k === 1 || k === 3 || k === 4),
      dy = +(k === 2 || k === 4 || k === 5)
    assert.equal(trunksIndices[i], (trunk ? 0 : 64 * 26) + (ring * 2 + dy) * (sides + 1) + pair + dx)
  }
})
