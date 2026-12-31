import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as lighting from '../../src/lighting/cache'
import * as volume from '../../src/lighting/cache-demand'
import * as host from '../../src/host'
import * as structure from '../../../../examples/rendering/spatial-scan/structure'
import * as desert from '../../../../examples/rendering/spatial-scan/desert'
import { readFileSync } from 'node:fs'
const { cells } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/features/rendering/precomputed-lighting/fixtures/02/cases.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
const cube = [0, 1, 2, 3, 4, 5]

test('actual film worlds request stable, distinct multi-level neighbours around visible geometry', () => {
  const wide = desert.desertWorld(true)
  const tower = structure.structureWorld(true)
  const keys = [
    volume.demand(structure.structureCamera(2 / 3), tower, 2, 3, 16, 2 / 3),
    volume.demand(desert.desertCamera(21 / 9), wide, 2, 3, 16, 21 / 9),
    volume.demand(desert.desertCamera(5 / 7, 0, 0, 1, 0, true), wide, 2, 3, 16, 5 / 7),
  ]
  for (const list of keys) {
    assert.equal(new Set(list).size, 16)
    assert.equal(new Set(list.map((k) => k.split(':')[0])).size, 3)
    for (const key of list) {
      const level = Number(key.split(':')[0])
      assert.equal(lighting.cellKey(volume.cellCenter(key, 2), level, 2), key)
    }
  }
  assert.notDeepEqual(keys[0], keys[1])
  assert.notDeepEqual(keys[1], keys[2])
  assert.deepEqual(
    volume.demand({ ...desert.desertCamera(21 / 9), iso: 300 }, wide, 2, 3, 16, 21 / 9),
    keys[1],
  )
})

test('translated, mirrored geometry brackets both sides of its first hit and ignores occluded geometry', () => {
  const world: host.RenderWorld = {
    id: 'lab',
    revision: 1,
    lights: [],
    textures: [],
    environment: {},
    surfaces: [{ id: 'wall', program: 'paint' }],
    meshes: [host.boxMesh('box')],
    instances: [
      { id: 'receiver', surface: 'wall', mesh: 'box', position: [0, 0, -4], scale: [-2, 2, 2] },
      { id: 'hidden', surface: 'wall', mesh: 'box', position: [0, 0, -80] },
      { id: 'behind', surface: 'wall', mesh: 'box', position: [0, 0, 5] },
    ],
  }
  const camera = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    projection: 'orthographic',
    height: 0.1,
    near: 0.1,
    far: 100,
  } as const
  const cells = volume.demand(camera, world, 2, 1, 8)
  assert.equal(cells.length, 8)
  for (const key of cells) assert.ok(Math.abs(volume.cellCenter(key, 2)[2] + 3) <= 2)
  assert.deepEqual(volume.demand({ ...camera, far: 1 }, world, 2, 1, 8), [])
  assert.throws(() => volume.demand(camera, world, 2, 0, 8))
  assert.throws(() => volume.cellCenter('0:1:2:', 2))
})

test('cell addresses use absolute metre coordinates, floor across zero and stable levels', () => {
  for (const [x, floor] of cells.positions) {
    const address = lighting.cellKey([x, 0, -4])
    assert.equal(address, [0, floor, 0, -2].join(':'))
    assert.equal(lighting.cellKey([x - 32 + 32, 0, -4]), address)
  }
  assert.equal(lighting.cellKey([4, 3, -1], 1), '1:1:0:-1')
  for (const vector of [
    [NaN, 0, 0],
    [0, 0],
    [0, 0, Infinity],
    [Number.MAX_VALUE, 0, 0],
  ])
    assert.throws(() => lighting.cellKey(vector))
  assert.throws(() => lighting.cellKey([0, 0, 0], 0, 0))
  assert.throws(() => lighting.cache({ capacity: 0 }))
})

test('two views consume one cube per shared cell, other worlds keep their own tickets', () => {
  const worlds = [1, 2].map((world) => lighting.cache<number>({ world, capacity: 3 }))
  let count = 0
  for (const [i, pool] of worlds.entries()) {
    pool.demand('left', cells.views[0], 0)
    pool.demand('right', cells.views[1], 0)
    for (const cell of cells.views.flat()) {
      const ticket = pool.request(cell)
      if (!ticket) continue
      count++
      assert.equal(worlds[1 - i].face(ticket, 0), false)
      for (const face of [...cube].reverse()) assert.ok(pool.face(ticket, face))
      if (cell === 'A') assert.deepEqual(pool.commit(1), [])
      assert.equal(pool.lookup(cell), undefined)
      assert.ok(pool.complete(ticket, i))
      assert.equal(pool.lookup(cell), undefined)
      assert.equal(pool.complete(ticket, 100), false)
    }
    assert.equal(pool.commit(3).length, 3)
    assert.equal(pool.lookup('B'), i)
    assert.deepEqual(pool.commit(4), [])
    pool.release('left')
    assert.equal(pool.lookup('B'), i)
    assert.equal(pool.stats().demanded, 2)
    pool.release('right')
    assert.equal(pool.stats().slots, 0)
  }
  assert.equal(count, 6)
})

test('a face cannot be duplicated, skipped, mixed across inputs, or submitted by an obsolete world', () => {
  const pool = lighting.cache<number>({ capacity: 1 })
  pool.demand('camera', ['A'], 0)
  const incomplete = pool.request('A')!
  assert.ok(pool.face(incomplete, 0))
  assert.equal(pool.complete(incomplete, 1), false)
  const duplicate = pool.request('A')!
  assert.ok(pool.face(duplicate, 0))
  assert.equal(pool.face(duplicate, 0), false)
  const mixed = pool.request('A')!
  for (const i of [0, 1, 2]) assert.ok(pool.face(mixed, i))
  pool.invalidate()
  const fresh = pool.request('A')!
  for (const i of [3, 4, 5]) assert.equal(pool.face(mixed, i), false)
  assert.equal(pool.complete(mixed, 10), false)
  for (const key of Object.keys(fresh)) assert.equal(pool.face({ ...fresh, [key]: 0 }, 0), false)
  for (const i of cube) assert.ok(pool.face(fresh, i))
  assert.ok(pool.complete(fresh, 15))
  pool.invalidate()
  assert.deepEqual(pool.commit(1), [])
  assert.equal(pool.lookup('A'), undefined)
  assert.equal(pool.stats().discarded, 4)
})

test('pending writes survive a single detached view, then reject a late completion after slot reuse', () => {
  const pool = lighting.cache<number>({ capacity: 1, slotBytes: 16 })
  pool.demand('v', ['A'], 0)
  pool.demand('w', ['A'], 0)
  const a = pool.request('A')!
  const releaseWrite = pool.pin(a)!
  pool.release('v')
  assert.ok(pool.face(a, 0))
  pool.demand('w', ['B'], 1)
  assert.equal(pool.request('B'), undefined)
  assert.equal(pool.stats().pins, 1)
  releaseWrite()
  const b = pool.request('B')!
  assert.equal(a.slot, b.slot)
  assert.ok(b.generation > a.generation)
  assert.equal(pool.complete(a, 10), false)
  for (const i of cube) assert.ok(pool.face(b, i))
  assert.ok(pool.complete(b, 20))
  pool.commit(2)
  const releaseRead = pool.pin(b)!
  pool.release('w')
  assert.equal(pool.stats().bytes, 16)
  assert.equal(pool.lookup('B'), undefined)
  releaseRead()
  releaseRead()
  assert.equal(pool.stats().bytes, 0)
  assert.equal(pool.stats().pins, 0)
})

test('device loss abandons impossible fences and renews the same view demand without stale addresses', () => {
  const pool = lighting.cache<string>({ capacity: 1 })
  pool.demand('v', ['A'], 0)
  const a = pool.request('A')!
  const oldRelease = pool.pin(a)!
  pool.lose()
  assert.equal(pool.stats().pins, 0)
  assert.equal(pool.next(1), 'A')
  const b = pool.request('A')!
  assert.equal(b.device, a.device + 1)
  oldRelease()
  assert.equal(pool.face(a, 0), false)
  assert.equal(pool.cancel(a), false)
  assert.equal(pool.cancel(b), true)
  assert.equal(pool.next(2), 'A')
})
