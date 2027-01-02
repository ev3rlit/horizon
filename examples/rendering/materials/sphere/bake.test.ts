import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bakeMaterial, createMaterialGraph, type MaterialTile } from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from '../../../../libraries/materials/catalog'
import { bakeSphereMaps, mapsFromTile, mergeSphereRows, sphereSession } from './bake'
import { specimen } from './specimen'

test('the four RGBA maps preserve top row, linear coverage and +Y normals with sRGB color only', () => {
  const planes = Array.from({ length: 4 }, () => new Float32Array(16))
  const tile: MaterialTile = { x: 0, y: 0, width: 2, height: 2, planes }
  planes[0].set([0.5, 0.003, 0.25, 0.25])
  planes[0].set([1, 1, 1, 1], 8)
  planes[1].set([0.0625, 0.75, 0.25, 0])
  // g = (0, -0.75) gives a unit normal (0, 0.6, 0.8). Lost slope variance is 0.0625.
  planes[2].set([0, -0.75, 0.625, 0.125])
  planes[2][7] = 0.25
  planes[2][11] = 0.5
  const maps = mapsFromTile(tile, [0.5, 2])
  assert.deepEqual(maps.extentM, [0.5, 2])
  assert.deepEqual([...maps.color.slice(0, 4)], [188, 10, 137, 64])
  assert.deepEqual([...maps.color.slice(8, 12)], [255, 255, 255, 255])
  assert.deepEqual([...maps.normal.slice(0, 4)], [128, 204, 230, 255])
  assert.deepEqual([...maps.orm.slice(0, 4)], [64, Math.round(255 * 0.125 ** 0.25), 191, 255])
  assert.deepEqual(maps.rangeM, [0, 0.5])
  assert.deepEqual(
    [...maps.height],
    [64, 64, 64, 255, 128, 128, 128, 255, 255, 255, 255, 255, 0, 0, 0, 255],
  )
  planes[2].fill(0)
  assert.deepEqual([...mapsFromTile(tile, [1, 1]).height.slice(0, 4)], [128, 128, 128, 255])
  assert.throws(() => mapsFromTile({ ...tile, width: 1 }, [1, 1]))
  planes[1][2] = NaN
  assert.throws(() => mapsFromTile(tile, [1, 1]))
})

test('a serialized brass edit changes shading and undo restores the four maps exactly', () => {
  const source = openCatalogEntry('brass', 'handle')
  const graph = createMaterialGraph({ ...catalogHost, source })
  const sample = () => bakeSphereMaps({ source: structuredClone(graph.save()), size: 12 })
  const before = sample()
  assert.deepEqual(before.extentM, [0.12, 0.12])
  const original = bakeMaterial(graph.read().plan!.surface, {
    width: 12,
    height: 12,
    extentM: before.extentM,
  })
  assert.deepEqual(mapsFromTile(original, before.extentM), before)
  assert.ok(graph.apply({ op: 'set', as: 'material', input: 'oxide', value: 1 }).ok)
  const after = sample()
  assert.notDeepEqual(before.color, after.color)
  assert.notDeepEqual(before.orm, after.orm)
  assert.ok(graph.undo().ok)
  assert.deepEqual(before, sample())
})

test('a physical crop preserves the file and a missing measurement stays blocked', () => {
  const source = openCatalogEntry('black_oak_veneer')
  const request = { source, size: 14 }
  const original = source.catalog!.extentM
  const crop = bakeSphereMaps({ ...request, spanM: [0.1, 0.2] })
  assert.deepEqual(crop.extentM, [0.1, 0.2])
  assert.notDeepEqual(crop.color, bakeSphereMaps(request).color)
  assert.deepEqual(source.catalog!.extentM, original)
  const verified = openCatalogEntry('byzantine_stone_wall')
  assert.deepEqual(bakeSphereMaps({ source: verified, size: 4 }).extentM, [2, 2])
  const draft = { ...verified, catalog: { ...verified.catalog!, extentM: null } }
  assert.throws(() => bakeSphereMaps({ source: draft, size: 4 }), /실물/)
  assert.throws(() => bakeSphereMaps({ source: draft, size: 4, spanM: [1, 1] }), /실물/)
  assert.throws(() => bakeSphereMaps({ ...request, size: 0 }))
  assert.throws(() => bakeSphereMaps({ ...request, spanM: [1, Infinity] }))
})

test('an open weave transmits coverage and transfers four detached buffers', () => {
  const maps = bakeSphereMaps({ source: openCatalogEntry('hessian_230'), size: 40 })
  const alpha = maps.color.filter((_, j) => j % 4 === 3)
  assert.ok(new Set(alpha).size > 1)
  const transfer = [maps.color, maps.orm, maps.normal, maps.height].map((a) => a.buffer)
  const sent = structuredClone(maps, { transfer })
  assert.equal(sent.color.length, 40 * 40 * 4)
  assert.ok(transfer.every((buffer) => buffer.byteLength === 0))
})

test('out-of-order strips reproduce the whole bake byte for byte, including displacement', () => {
  const request = { source: openCatalogEntry('brass', 'handle'), size: 19 }
  const parts = [
    { y: 15, height: 4 },
    { y: 5, height: 10 },
    { y: 0, height: 5 },
  ].map((rows) => bakeSphereMaps({ ...request, rows }))
  assert.notDeepEqual(parts[0].rangeM, parts[1].rangeM)
  assert.equal(parts[0].size, 19)
  assert.equal(parts[0].normal.length, 4 * 19 * 4)
  assert.deepEqual(mergeSphereRows(parts), bakeSphereMaps(request))
  assert.throws(() => mergeSphereRows(parts.slice(1)))
  assert.throws(() => mergeSphereRows([...parts, parts[0]]))
  assert.throws(() => mergeSphereRows([{ ...parts[0], extentM: [4, 1] }, ...parts.slice(1)]))
  assert.throws(() => bakeSphereMaps({ ...request, rows: { y: 12, height: 8 } }))
})

test('refinement uses the physical footprint and four samples of the corresponding full resolution region', () => {
  const model = specimen('concrete_wall_005')
  const source = model.original,
    extentM = source.catalog!.extentM!
  const detail = { resolution: 64, region: { x: 12, y: 28, width: 8, height: 8 } }
  const maps = bakeSphereMaps({ source, size: 8, detail })
  const full = bakeMaterial(model.plan!.surface, { width: 64, height: 64, extentM, samples: 4 })
  const crop = full.planes.map((p) =>
    Float32Array.from(
      { length: 8 * 8 * 4 },
      (_, i) => p[((28 + Math.floor(i / 32)) * 64 + 12) * 4 + (i % 32)],
    ),
  )
  const expected = mapsFromTile({ ...detail.region, planes: crop }, extentM)
  assert.deepEqual(maps, expected)
  assert.throws(() => bakeSphereMaps({ source, size: 16, detail }))
  assert.throws(() => bakeSphereMaps({ source, size: 8, detail, rows: { y: 0, height: 8 } }))
})
test('repeated input edits reuse the stable pigment and shape without accepting invalid bindings', () => {
  const model = specimen('concrete_wall_005')
  const session = sphereSession()
  bakeSphereMaps({ source: model.original, size: 48 }, session)
  const cold = session.evaluator.status().executed
  for (const roughness of [0.38, 0.46, 0.42, 0.83]) {
    const request = { source: model.edit({ roughness }), size: 48 }
    const maps = bakeSphereMaps(request, session)
    const hit = session.evaluator.status()
    assert.ok(hit.reused > 0 && hit.executed < cold / 2, JSON.stringify(hit))
    assert.ok(hit.registers <= 64 * 1024)
    const target = model.edit({ roughness })
    assert.deepEqual(maps, bakeSphereMaps({ source: target, size: 48 }))
  }
  assert.throws(() => model.edit({ roughness: NaN }))
  assert.throws(() => model.edit({ unknown: 0.4 }))
  assert.throws(() => model.edit({ roughness: 2 }))
  const broken = structuredClone(model.original)
  Reflect.set(broken.source.program.compose[1].options, 'id', 'not-registered')
  // The root selection is part of the validated graph envelope.
  assert.throws(() => bakeSphereMaps({ source: broken, size: 48 }, session))
})
