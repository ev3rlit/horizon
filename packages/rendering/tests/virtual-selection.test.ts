import assert from 'node:assert/strict'
import test from 'node:test'
import { axisRotation } from '../src/scene/math'
import { boxMesh } from '../src/scene/meshes'
import type { Instance, Vec3 } from '../src/scene/types'
import { createPageSelector } from '../src/virtual/selection'
import type { GeometryPage, GeometryView, VirtualMesh } from '../src/virtual/types'

const page = (
  id: string,
  children: string[] = [],
  error = 0,
  center: Vec3 = [0, 0, 0],
  radius = 1,
): GeometryPage => ({
  id,
  children,
  error,
  center,
  radius,
  triangles: 12,
  bytes: 1024,
  hash: 1,
})
const mesh: VirtualMesh = {
  id: 'rock',
  root: 'rock',
  pages: [
    page('rock', ['left', 'right'], 0.1),
    page('left', ['a', 'b'], 0.025, [-0.5, 0, 0], 0.5),
    page('right', ['c', 'd'], 0.025, [0.5, 0, 0], 0.5),
    page('a'),
    page('b'),
    page('c'),
    page('d'),
  ],
}
const data = new Map(mesh.pages.map(({ id }) => [id, boxMesh(id, 1)]))
const resident = (id: string) => data.get(id)
const place = (z: number, id = 'one'): Instance => ({
  id,
  mesh: 'rock',
  surface: 'stone',
  position: [0, 0, z],
})
// Focal length 100 px. The root's projected error reaches 1 px at 11 m.
const view: GeometryView = {
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.01, fov: Math.PI / 2 },
  size: [200, 200],
}

test('every subset of arrived pages covers each patch exactly once, with or without its ancestors', () => {
  const select = createPageSelector([mesh])
  const ids = mesh.pages.slice(1).map((p) => p.id)
  for (let mask = 0; mask < 1 << ids.length; mask++) {
    const has = (id: string) => id === mesh.root || !!(mask & (1 << ids.indexOf(id)))
    const result = select([place(-2)], [view], (id) => (has(id) ? resident(id) : undefined), 1)
    // All three groups must be requested even when neither child has arrived.
    assert.deepEqual([...result.demand.keys()], ['rock', 'left', 'right'])
    const split = has('left') && has('right')
    const left = has('a') && has('b')
    const right = has('c') && has('d')
    const cut = !split
      ? ['rock']
      : [...(left ? ['a', 'b'] : ['left']), ...(right ? ['c', 'd'] : ['right'])]
    assert.deepEqual(result.cuts.get('one'), cut)
    assert.equal(result.selectedTriangles, cut.length * 12)
    assert.equal(result.sourceTriangles, 48)
    assert.equal(result.fallbacks, split ? Number(!left) + Number(!right) : 1)
  }
})

test('priorities use the largest visible error but each instance gets its own shadow-safe cut', () => {
  const select = createPageSelector([mesh])
  const instances = [
    place(-2, 'near'),
    place(-8, 'mid'),
    place(-20, 'far'),
    place(3, 'behind'),
    { ...place(-1, 'other'), mesh: 'house' },
  ]
  const result = select(instances, [view], resident, 1)
  assert.deepEqual(
    [...result.cuts],
    [
      ['near', ['a', 'b', 'c', 'd']],
      ['mid', ['left', 'right']],
      ['far', ['rock']],
      ['behind', ['rock']],
    ],
  )
  assert.equal(result.selectedTriangles, 96)
  assert.equal(result.sourceTriangles, 192)
  assert.ok(Math.abs(result.demand.get('rock')! - 10) < 1e-8)
  assert.deepEqual(select(instances.reverse(), [view], resident, 1).demand, result.demand)
})

test('the coarsening margin follows instance identity, is released at distance and pruned on removal', () => {
  const select = createPageSelector([mesh])
  select([place(-10, 'a'), place(-15, 'b')], [view], resident, 1)
  const middle = [place(-12, 'b'), place(-12, 'a')]
  const result = select(middle, [view], resident, 1)
  assert.deepEqual(
    [...result.cuts],
    [
      ['b', ['rock']],
      ['a', ['left', 'right']],
    ],
  )
  assert.equal(select([place(-13, 'a')], [view], resident, 1).demand.size, 0)
  select([place(-10, 'a')], [view], resident, 1)
  select([], [view], resident, 1)
  assert.equal(select(middle, [view], resident, 1).demand.size, 0)
})

test('the finest eye wins with its own camera, render height, aspect and field of view', () => {
  const select = createPageSelector([mesh])
  const back = { ...view.camera, rotation: axisRotation([0, 1, 0], Math.PI) }
  const target = place(20)
  const other: GeometryView = { camera: back, size: [400, 400] }
  assert.equal(select([target], [view, { camera: back, size: view.size }], resident, 1).demand.size, 0)
  const result = select([target], [view, other], resident, 1)
  assert.deepEqual(result.cuts.get('one'), ['left', 'right'])
  assert.deepEqual(select([target], [other, view], resident, 1), result)
  assert.equal(select([target], [view], resident, 1).demand.size, 0)
  assert.equal(
    select([target], [{ ...view, camera: { ...back, fov: 0.6 } }], resident, 1).demand.size,
    1,
  )
  const side: Instance = { ...place(-6), position: [9, 0, -6] }
  assert.equal(select([side], [view], resident, 1).demand.size, 0)
  assert.equal(select([side], [{ ...view, size: [400, 200] }], resident, 1).demand.size, 1)
})

test('mirrored scales transform local centers before rotation, with independent refinement for each half', () => {
  const select = createPageSelector([mesh])
  const turn = axisRotation([0, 1, 0], Math.PI / 2)
  const instance: Instance = { ...place(-6), rotation: turn, scale: [-2, 1, 1] }
  const result = select([instance], [view], resident, 1)
  assert.deepEqual(result.cuts.get('one'), ['left', 'c', 'd'])
  assert.deepEqual([...result.demand.keys()], ['rock', 'right'])
  const offset: Vec3 = [1e9, 0, 1e9]
  const translated: Instance = { ...instance, position: [1e9, 0, 1e9 - 6] }
  const camera = { ...view.camera, position: offset }
  assert.deepEqual(select([translated], [{ ...view, camera }], resident, 1), result)
  assert.deepEqual(select([{ ...place(-20), scale: 2 }], [view], resident, 1).cuts.get('one'), [
    'left',
    'right',
  ])
})

test('reference and root-only modes override visibility and leave no sticky history', () => {
  const select = createPageSelector([mesh])
  const full = select([place(50)], [view], resident, 0)
  assert.equal(full.selectedTriangles, full.sourceTriangles)
  assert.equal(full.demand.size, 3)
  assert.equal(select([place(-12)], [view], resident, 1).demand.size, 0)
  const root = select([place(-0.1)], [view], resident, Infinity)
  assert.deepEqual(root.cuts.get('one'), ['rock'])
  assert.equal(root.demand.size, 0)
  const close = select([place(-0.1)], [view], resident, 1)
  assert.ok(Number.isFinite(close.demand.get('rock')))
  assert.equal(close.selectedTriangles, 48)
})
