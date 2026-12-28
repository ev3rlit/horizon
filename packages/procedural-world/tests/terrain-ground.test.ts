import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { sampleRaster } from '@everlight/rendering/features'
import { generateTerrain } from '../src/terrain.js'
import { connectWash } from '../src/terrain/earthwork.js'
import type { Recipe } from '../src/authoring.js'
const read = (): Recipe =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/features/procedural-world/verification/red-mesa.world.json',
        import.meta.url,
      ),
      'utf8',
    ),
  )
test('global watershed, connected sections, detail crop, altered earthwork and outfall', () => {
  const recipe = read()
  const a = generateTerrain(recipe)
  assert.equal(a.land.raster.columns, 1025)
  // A distant pass opens on both sides of the outfall. Its banks must
  // not rise several hundred metres within one or two coarse cells.
  for (const x of [96, 224]) assert.ok(a.original(x, -4096) - a.original(160, -4096) < 64)
  assert.ok(a.original(160, -3152) > a.original(920, -3152))
  assert.equal(a.raster.columns, 2049)
  assert.equal(a.culvert.down, a.land.outletIndex)
  assert.ok(a.culvert.inlet.y > a.culvert.outlet.y)
  assert.throws(() => connectWash(a.land, a, 'wash', 25), /pw.drainage/)
  const field = a.detail(-0.01, 920)
  assert.deepEqual(field.origin, [-15.125, 905])
  assert.equal(field.columns, 241)
  for (let t = -3; t <= 3; t += 0.5) {
    const x: number = field.origin[0] + 15 + t,
      z = 920
    assert.ok(
      Math.abs(sampleRaster(a.raster, x, z) + sampleRaster(field, x, z) - a.visible(x, z)) < 1e-4,
    )
  }
  const first = a.detail(0.51, 919.57, 2)
  assert.equal(first, a.detail(0.52, 919.58, 3))
  a.detail(63, 852, 4)
  const cold = a.detail(0.51, 919.57, 5)
  assert.deepEqual(first.data, cold.data)
  for (const road of [a.main, a.side]) {
    for (let s = 0; s < road.length; s += 0.27)
      for (const t of [0, -3, 3, 3.49, -3.49]) {
        const p = road.point(s, t)
        assert.ok(Math.abs(p.y - a.height(p.x, p.z)) <= 0.005, 'point at ' + s + ' t=' + t)
      }
  }
  for (const t of [-5, -3.5, 0, 3.5, 5])
    assert.deepEqual(a.side.point(0, t), a.main.point(a.junctionS - t, a.main.laneM))
  const bent = read()
  bent.nodes[2].args.anchors[5].offsetM = 12
  const b = generateTerrain(bent, a)
  assert.equal(b.land, a.land)
  assert.equal(b.main.spans[8], a.main.spans[8])
  assert.equal(b.culvert.down, a.culvert.down)
  const before = a.earthwork(),
    after = b.earthwork()
  assert.ok(after.cut < before.cut && after.fill > before.fill)
  const fine = b.earthwork(0.25)
  for (const key of ['cut', 'fill'] as const)
    assert.ok(Math.abs(fine[key] - after[key]) < 0.02 * fine[key])
})
test('a second seed and a different route drain the entire altered basin', () => {
  const recipe = read()
  recipe.seed = 941
  recipe.nodes[2].args.anchors[11].xyz[0] = -60
  const b = generateTerrain(recipe, undefined, true)
  assert.equal(b.culvert.down, b.land.outletIndex)
  assert.ok(Math.abs(b.main.length - 2064.926287495) < 1e-6)
})
