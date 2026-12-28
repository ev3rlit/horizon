import assert from 'node:assert/strict'
import { test } from 'node:test'
import { farSurface } from '@everlight/rendering/features'
import { farSpace } from '@everlight/rendering/host'

// Transfer exercise: two candidates in the same cell, another across zero, one on a ridge.
type Cell = readonly [x: number, z: number, candidate: number]
const cells: Cell[] = [
  [-0.2, 3.1, 0],
  [-0.2, 3.1, 1],
  [1.3, -2.7, 0],
  [4, 5, 0],
]
function root([x, z, candidate]: Cell, seed = 15807) {
  const i = Math.floor(x),
    j = Math.floor(z),
    axis = seed + 2 * candidate
  return [i + farSurface.white(i, j, axis), j + farSurface.white(i, j, axis + 1)]
}

test('ridge candidates survive traversal changes, signed cells and a second candidate at one site', () => {
  const world = cells.map((c) => root(c))
  assert.deepEqual(
    cells
      .toReversed()
      .map((c) => root(c))
      .reverse(),
    world,
  )
  assert.deepEqual(root([-0.9, 3.8, 0]), world[0])
  assert.ok(world[0][0] >= -1 && world[0][0] < 0)
  assert.notDeepEqual(world[0], world[1])
  assert.notDeepEqual(root(cells[0], 20000), world[0])
})

test('turning the view updates one aligned slot and a new generation restores all slots', () => {
  const world = cells.map((c) => root(c))
  // A half-plane is enough to change the fourth slot without reordering the source.
  const selected = (dx: number, dz: number) =>
    new Float32Array(world.flatMap(([x, z], i) => [i, Number(dx * x + dz * z > 0), 0, 0]))
  function writes(previous: Float32Array, next: Float32Array) {
    const copy = previous.length === next.length ? previous.slice() : new Float32Array(next.length)
    const spans = farSpace.changedWords(previous, next, 0, 4).map(({ start, end }) => {
      const part = next.subarray(start, end)
      copy.set(part, start)
      return [4 * start, part.byteLength]
    })
    assert.deepEqual(copy, next)
    return spans
  }
  const a = selected(0, 1),
    b = selected(-1, 0)
  const empty = new Float32Array()
  assert.deepEqual(writes(empty, a), [[0, 64]])
  assert.deepEqual(writes(a, a.slice()), [])
  assert.deepEqual(writes(a, b), [[48, 16]])
  assert.deepEqual(writes(b, a), [[48, 16]])
  assert.deepEqual(writes(a, a.slice(0, 12)), [[0, 48]])
  // The caller must forget the previous snapshot when the resource is lost.
  assert.deepEqual(writes(empty, a), [[0, 64]])
})
