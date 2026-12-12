import { partition } from '../src/three/partition'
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
  type World,
} from '../src/engine/index'
import { footprints } from '../src/three/occlusion'
import { stems } from '../src/three/foliage'
const flat = { positions: new Float32Array([-400, 2, -400, 400, 2, -400, -400, 2, 400, 400, 2, 400]) }
function fixture(): World {
  const w = parseWorld(readFileSync('worlds/03-krossa.json', 'utf8'))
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
