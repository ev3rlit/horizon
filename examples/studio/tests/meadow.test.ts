import { partition } from '../../../src/three/partition'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  plant,
  parseWorld,
  scatter,
  surfaceAt,
  geometryKeys,
  changedParts,
  serializeWorld,
  type World,
} from '../../../packages/engine/src/index'
import { footprints } from '../../../src/three/occlusion'
import { stems } from '../../../src/three/foliage'
const flat = { positions: new Float32Array([-400, 2, -400, 400, 2, -400, -400, 2, 400, 400, 2, 400]) }
function fixture(): World {
  const w = parseWorld(readFileSync('examples/studio/worlds/03-krossa.json', 'utf8'))
  for (const field of w.meadows ?? []) field.count = 80
  for (const field of w.rocks ?? []) {
    field.count = 20
    field.center = [0, 44]
    field.radius = 19
  }
  return w
}
test('Grass placement is reproducible, submerged roots are excluded, IDs survive field reordering', () => {
  const world = fixture()
  const rows = plant(world, flat)
  assert.ok(rows.length > 10)
  for (const tuft of rows) {
    const [x, y, z] = tuft.center
    assert.equal(y, surfaceAt(flat, x, z))
    assert.ok(tuft.height > 0 && tuft.width > 0)
  }
  const order = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  assert.deepEqual(
    rows.sort(order),
    plant({ ...world, meadows: world.meadows!.toReversed() }, flat).sort(order),
  )
  const before = geometryKeys(world)
  world.meadows![0].height += 0.2
  assert.deepEqual(changedParts(geometryKeys(world), before), {
    sections: false,
    plants: true,
    noise: false,
    terrain: false,
    rocks: false,
  })
  world.water!.level = 2
  assert.deepEqual(plant(world, flat), [])
  assert.notEqual(geometryKeys(world).plants, before.plants)
  world.meadows![0].id = world.rocks![0].id
  assert.throws(() => parseWorld(JSON.stringify(world)), /중복/)
})
test('Dune thinning affects only windward plants, preserving survivor IDs and other batches', () => {
  const world = parseWorld(readFileSync('examples/studio/worlds/04-stokksnes.json', 'utf8'))
  const dunes = world.terrain.elevation!.dunes!
  dunes.heading = 90
  const patch = world.meadows![0]
  world.meadows = [patch]
  patch.center = [0, 0]
  patch.count = 1000
  patch.radius = 10
  // y = 20 + 0.4x. No nearby water, steep enough to reach full thinning.
  const hillside = { positions: new Float32Array([-20, 12, -20, 20, 28, -20, -20, 12, 20, 20, 28, 20]) }
  const keys = geometryKeys(world)
  const before = plant(world, hillside)
  assert.ok(before.length > 100)
  patch.windwardThinning = 0
  assert.deepEqual(plant(world, hillside), before)
  patch.windwardThinning = 0.5
  const edited = parseWorld(serializeWorld(world))
  const after = plant(edited, hillside)
  assert.ok(after.length > 0 && after.length < before.length)
  const kept = new Set(after.map((t) => t.id))
  assert.deepEqual(
    before.filter((t) => kept.has(t.id)),
    after,
  )
  assert.deepEqual(changedParts(geometryKeys(edited), keys), {
    terrain: false,
    sections: false,
    plants: true,
    rocks: false,
    noise: false,
  })
  patch.windwardThinning = 1
  assert.deepEqual(plant(world, hillside), [])
  dunes.heading = 270
  assert.deepEqual(plant(world, hillside), before)
  world.environment.wind = -100
  assert.deepEqual(plant(world, hillside), before)
  patch.windwardThinning = 1.1
  assert.throws(() => parseWorld(JSON.stringify(world)), /windwardThinning/)
  patch.windwardThinning = 0.5
  delete world.terrain.elevation!.dunes
  assert.throws(() => parseWorld(JSON.stringify(world)), /사구/)
})

test('Footprint rasterization is commutative, wraps no samples and stays finite', () => {
  const world = fixture()
  const plants = plant(world, flat),
    rocks = scatter(world, flat)
  const a = footprints({ rocks, plants }, [0, 44])
  assert.deepEqual(a, footprints({ rocks: rocks.toReversed(), plants: plants.toReversed() }, [0, 44]))
  assert.ok(a.some((n) => n > 0))
  assert.ok(footprints({ rocks, plants }, [400, 500]).every((n) => n === 0))
})
test('Blade and cotton meshes have valid indices and actual geometry at their tops', () => {
  for (const family of ['cotton', 'sedge'] as const) {
    const g = stems(family)
    const uv = g.getAttribute('uv'),
      p = g.getAttribute('position')
    assert.ok(g.index!.array.every((i) => i < p.count))
    assert.equal(uv.count, p.count)
    assert.equal(
      Array.from({ length: uv.count }, (_, i) => uv.getX(i) > 1).some(Boolean),
      family === 'cotton',
    )
    assert.ok(g.boundingSphere!.radius > 0)
    g.dispose()
  }
})

test('Spatial batching preserves each stable ID and never mutates the original ordering', () => {
  const rows = plant(fixture(), flat)
  const ids = rows.map((row) => row.id)
  const groups = partition(rows, 7)
  assert.ok(groups.length > 1 && groups.every((group) => group.length > 0 && group.length <= 7))
  assert.deepEqual(
    groups
      .flat()
      .map((row) => row.id)
      .sort(),
    ids.toSorted(),
  )
  assert.deepEqual(
    rows.map((row) => row.id),
    ids,
  )
  assert.deepEqual(partition(rows, 7), groups)
  assert.throws(() => partition(rows, 0), RangeError)
})

test('Broad contacts are radially symmetric even where multiple raster resolutions overlap', () => {
  const rocks = [0.5, 10, 48, 200].map((width, i) => ({
    id: String(i),
    center: [0, 2, 0] as [number, number, number],
    scale: [width, 1, width] as [number, number, number],
    tilt: 0,
    yaw: 0,
  }))
  const values = footprints({ rocks, plants: [] }, [0, 0])
  assert.deepEqual(values, values.toReversed())
  assert.deepEqual(values, footprints({ rocks: rocks.toReversed(), plants: [] }, [0, 0]))
  assert.equal(values[512 * 1024 + 512], 255)
  assert.equal(footprints({ rocks, plants: [] }, [700, 0]).some(Boolean), false)
})
