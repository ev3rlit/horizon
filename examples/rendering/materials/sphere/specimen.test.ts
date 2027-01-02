import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMaterialGraph, materialBake } from '@everlight/rendering/material'
import { catalogEntries, catalogHost, catalogVariants } from '../../../../libraries/materials/catalog'
import { specimen } from './specimen'
import { bakeSphereMaps } from './bake'

test('all catalog variants expose editable physical spans or the explicitly unscaled draft', () => {
  let computed = 0
  const blocked: string[] = []
  for (const entry of catalogEntries) {
    const variants = catalogVariants(entry.id)
    for (const variant of entry.family.startsWith('X') ? variants : [undefined, ...variants]) {
      const model = specimen(entry.id, variant)
      assert.equal(model.original.catalog?.variant, variant)
      assert.equal(model.original.catalog?.use, entry.use)
      if (!entry.extentM) {
        blocked.push(entry.id)
        assert.equal(model.span, 0)
        assert.throws(() => bakeSphereMaps({ source: model.original, size: 8, spanM: [1, 1] }))
        continue
      }
      assert.ok(model.span > 0 && model.span <= Math.min(...entry.extentM))
      for (const key of ['roughness', 'depthM', 'pitchM', 'direction', 'seed']) {
        assert.ok(Number.isFinite(model.values[key]), entry.id + '/' + key)
      }
      assert.equal(model.edit(model.values), model.original)
      const maps = bakeSphereMaps({ source: model.original, size: 8, spanM: [model.span, model.span] })
      // Check device declaration coverage for every variant. Browser tests draw representative bakes.
      const bake = materialBake('specimen', model.plan!.surface, {
        width: 2048,
        height: 2048,
        extentM: maps.extentM,
        mode: 'bake',
        precision: 'full',
        retain: true,
        samples: 4,
      })
      assert.equal(bake.planes.length, 4)
      for (const plane of [maps.color, maps.normal, maps.orm, maps.height])
        assert.equal(plane.length, 256)
      assert.ok(maps.rangeM.every(Number.isFinite))
      computed++
    }
  }
  assert.deepEqual(blocked, [])
  assert.equal(computed, 972)
})
test('the preview edits real graph arguments and leaves the provider and the optical boundary intact', () => {
  const model = specimen('brass', 'handle')
  const file = model.edit({ ...model.values, roughness: 0.78, oxide: 0.67, seed: 19 })
  const graph = createMaterialGraph({ ...catalogHost, source: JSON.parse(JSON.stringify(file)) })
  assert.ok(graph.read().valid)
  assert.deepEqual(graph.read().catalog, model.original.catalog)
  assert.equal(graph.read().calls[0].options.oxide, 0.67)
  assert.equal(graph.read().calls[0].options.roughness, 0.78)
  assert.deepEqual(specimen('brass', 'handle').original, model.original)
  assert.throws(() => model.edit({ unknown: 2 }))
  assert.throws(() => model.edit({ roughness: 1.5 }))
})
