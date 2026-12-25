import assert from 'node:assert/strict'
import test from 'node:test'
import { DataUtils } from 'three/webgpu'
import { groundContact } from '../../../src/three/ground-contact'
import { readFileSync } from 'node:fs'
import { cellularNoise, hash, noiseTile } from '../../../packages/engine/src/terrain'
import { parseWorld } from '../../../packages/engine/src/world'
import { geometryKeys } from '../../../packages/engine/src/compile'
import { materialKey, sceneKey } from '../../../src/three/scene-key'

test('Worley gap matches the two nearest periodic sites, including across tile corners', () => {
  const seed = 6284
  const sample = cellularNoise(seed)
  const distances: number[] = []
  for (const [x, y] of [
    [0, 0],
    [0.13, 31.9],
    [7.5, 9.12],
    [31.87, 31.98],
  ]) {
    distances.length = 0
    for (let j = 0; j < 32; j++)
      for (let i = 0; i < 32; i++) {
        const dx = Math.abs(i + 0.12 + 0.76 * hash(i, j, seed + 10) - x)
        const dy = Math.abs(j + 0.12 + 0.76 * hash(i, j, seed + 11) - y)
        distances.push(Math.hypot(Math.min(dx, 32 - dx), Math.min(dy, 32 - dy)))
      }
    distances.sort((a, b) => a - b)
    const gap = distances[1] - distances[0]
    for (const [u, v] of [
      [x, y],
      [x - 32, y + 32],
      [x + 64, y - 32],
    ])
      assert.ok(Math.abs(sample(u, v) - gap) < 1e-6)
  }
})

test('noise atlas carries the seeded gap in alpha without a separate sampler', () => {
  const tile = noiseTile(123, 64)
  const gap = cellularNoise(123)
  for (let j = 0; j < 64; j++)
    for (let i = 0; i < 64; i++)
      assert.equal(tile[4 * (i + j * 64) + 3], Math.round(255 * Math.min(1, gap(i / 2, j / 2))))
  assert.deepEqual(tile, noiseTile(123, 64))
  assert.notDeepEqual(
    tile.filter((_, i) => i % 4 === 3),
    noiseTile(124, 64).filter((_, i) => i % 4 === 3),
  )
})

test('switching layers keeps the mesh and rebuilds the material, including on a river axis edit', () => {
  const doc = JSON.parse(readFileSync('examples/studio/worlds/08-romsdalen.json', 'utf8'))
  const layered = parseWorld(JSON.stringify(doc))
  assert.equal(layered.render.passes?.layeredMaterials, true)
  doc.render.passes.layeredMaterials = false
  const original = parseWorld(JSON.stringify(doc))
  assert.deepEqual(geometryKeys(original), geometryKeys(layered))
  assert.notEqual(materialKey(original), materialKey(layered))
  assert.notEqual(sceneKey(original), sceneKey(layered))
  doc.render.passes.layeredMaterials = true
  doc.terrain.elevation.alpine.bench.course.heading -= 20
  assert.notEqual(materialKey(layered), materialKey(parseWorld(JSON.stringify(doc))))
  const plains = JSON.parse(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  plains.render.passes = { layeredMaterials: true }
  assert.throws(() => parseWorld(JSON.stringify(plains)), /layeredMaterials/)
})

test('rock contact follows a high sloping plane at texel centres and survives a mesh rollback', () => {
  const plane = (base: number) => ({
    positions: Float32Array.from(
      [-4, -4, 4, -4, -4, 4, 4, 4].flatMap((v, i, a) =>
        i % 2 ? [] : [v, base + 0.25 * v - 0.125 * a[i + 1], a[i + 1]],
      ),
    ),
  })
  const field = groundContact([0, 0], 4, 8)
  const high = plane(3200)
  field.set(high)
  const version = field.map.version
  field.set(high)
  assert.equal(field.map.version, version)
  field.set(plane(-17))
  assert.equal(field.datum.value, -17)
  field.set(high)
  assert.equal(field.datum.value, 3200)
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 4; col++) {
      const offset = DataUtils.fromHalfFloat(field.map.image.data![row * 4 + col])
      assert.equal(offset, (2 * col - 3) * 0.25 - (2 * row - 3) * 0.125)
    }
  field.dispose()
})
