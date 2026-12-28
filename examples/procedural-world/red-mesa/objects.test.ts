import test from 'node:test'
import assert from 'node:assert/strict'
import { validateWorld } from '@everlight/rendering/host'
import { sampleRaster } from '@everlight/rendering/features'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import type { Recipe } from '@everlight/procedural-world/authoring'
import recipe from './red-mesa.world.json' with { type: 'json' }
import { structures, planting } from './objects'

test('the yard uses module finishes and the slab closes against graded ground', () => {
  const draft = structuredClone(recipe) as unknown as Recipe
  const land = generateTerrain(draft, undefined, true)
  const batch = structures(land)
  const plants = planting(land)
  const near = plants.around(0, 900)
  validateWorld({
    id: 'yard',
    revision: 1,
    environment: {},
    lights: [],
    ...batch,
    instances: [...batch.instances, ...near],
  })
  assert.ok(batch.instances.length < 48)
  const doors = batch.instances.filter((i) => i.mesh === 'shutter')
  assert.deepEqual(
    doors.map((i) => i.tags),
    land.buildings.flatMap((b) => b.modules.map((m) => m.key)),
  )
  assert.deepEqual(
    doors.map((i) => i.surface),
    ['local_rust', ...Array(7).fill('local_trim')],
  )
  assert.deepEqual(
    doors.map((i) => i.position[2]),
    land.buildings.flatMap((b) => b.modules.map((m) => m.centerZ)),
  )
  const edit = draft.nodes[5].args
  edit.overrides.push({ key: ['shed', 'west', 'bay-3', 'door'], finish: 'sand' })
  const changed = structures(generateTerrain(draft, land, true))
  const diffs = batch.instances.filter((a, i) => a.surface !== changed.instances[i].surface)
  assert.deepEqual(
    diffs.map((i) => i.tags),
    [edit.overrides.at(-1).key],
  )
  const mesh = batch.meshes.find((m) => m.id === 'pad_apron')!
  const {
    minXZ: [x, z],
    maxXZ: [right, far],
    y,
  } = land.pad
  let buried = 0
  for (let j = 0; j < mesh.positions.length; j += 3) {
    const px = x + mesh.positions[j],
      pz = z + mesh.positions[j + 2],
      py = y + mesh.positions[j + 1]
    assert.ok(mesh.normals[j + 1] > 0)
    if (Math.max(x - px, px - right, z - pz, pz - far) < 1.2) continue
    assert.ok(py <= land.visible(px, pz) + 1e-5 && py <= sampleRaster(land.raster, px, pz) + 1e-5)
    buried++
  }
  assert.ok(buried >= 2 * (right - x + far - z))
  const sites = new Map(land.sites.map((s) => [s.key, s]))
  const variants = new Set<string>()
  for (const instance of near) {
    const site = sites.get(plants.keys.get(instance.id)! as string[])!
    if (site.family === 'grass' || site.family === 'scrub') {
      assert.deepEqual(instance.position, [site.x, site.y, site.z])
      variants.add(instance.mesh)
    }
  }
  assert.deepEqual(variants, new Set(['grass', 'scrub', 'scrub1', 'scrub2']))
  for (const m of batch.meshes.filter((m) => variants.has(m.id))) {
    for (let j = 0; j < m.positions.length; j += 3) {
      const [x, y, z] = m.positions.subarray(j, j + 3)
      assert.ok(Math.hypot(x, z) < 0.65)
      if (j % 18 < 6) assert.ok(y < 0)
    }
  }
})
