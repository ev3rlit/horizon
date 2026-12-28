import test from 'node:test'
import assert from 'node:assert/strict'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import type { Recipe } from '@everlight/procedural-world/authoring'
import recipe from './red-mesa.world.json' with { type: 'json' }
import { cliffs } from './cliffs'

test('stratified faces have buried toes, a clear valley and reuse the eroded basin across road edits', () => {
  const land = generateTerrain(recipe as unknown as Recipe, undefined, true)
  const batch = cliffs(land)
  let triangles = 0
  const walls = new Set<number>()
  for (const [i, m] of batch.meshes.entries()) {
    const {
      position: [cx, , cz],
      mesh,
    } = batch.instances[i]
    assert.equal(mesh, m.id)
    const { positions: p, normals: n, colors: c, indices } = m
    assert.ok(n && c)
    assert.ok(indices.every((v) => v * 3 < p.length))
    assert.ok(c.every((v) => Number.isFinite(v) && v >= 0))
    let depth = 0,
      height = 0
    for (let j = 0; j < p.length; j += 3) {
      const x = cx + p[j],
        z = cz + p[j + 2]
      assert.ok(Math.abs(x) > 320)
      assert.ok(Math.abs(1 - Math.hypot(n[j], n[j + 1], n[j + 2])) < 1e-5)
      const lift = p[j + 1] - land.original(x, z)
      depth = Math.min(depth, lift)
      height = Math.max(height, lift)
      if (lift > 50 && Math.abs(n[j + 1]) < 0.25) walls.add(Math.sign(x))
    }
    assert.ok(depth < -8 && height > 18, mesh + ' ' + depth + ' ' + height)
    triangles += indices.length / 3
  }
  assert.ok(triangles > 0 && triangles < 50000)
  assert.deepEqual(walls, new Set([-1, 1]))
  const edit = structuredClone(recipe) as unknown as Recipe
  edit.nodes[2].args.anchors[5].offsetM = 12
  assert.equal(cliffs(generateTerrain(edit, land, true)), batch)
})
