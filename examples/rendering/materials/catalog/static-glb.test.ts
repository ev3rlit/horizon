import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { loadModelGltf } from '@everlight/rendering/host'
import { createMaterialGraph, restoreMaterial } from '@everlight/rendering/material'
import { openCatalogEntry, catalogHost } from './index'
import { exportCatalogGlb } from './static-glb'

function prepare(key: string) {
  const file = openCatalogEntry(key)
  const graph = createMaterialGraph({ ...catalogHost, source: file })
  const result = graph.inspect('material', 'value', {
    width: 8,
    height: 6,
    extentM: file.catalog!.extentM!,
  })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return { file, tile: result.value, digest: graph.read().digest }
}
test('Catalog GLB decodes at real metre dimensions with top-down colour, tangent normals, shared ORM and emission', async () => {
  const { file, tile, digest } = prepare('wood_cabinet_worn_long')
  const [w, h] = file.catalog!.extentM!
  assert.notEqual(w, h)
  const bytes = exportCatalogGlb(file, tile, digest, 'sample.glb')
  assert.deepEqual(bytes, exportCatalogGlb(file, tile, digest, 'sample.glb'))
  const read = await loadModelGltf(bytes, {
    revision: 1,
    decode: async (raw) => {
      const { width, height, data } = PNG.sync.read(Buffer.from(raw))
      assert.deepEqual([width, height], [8, 6])
      return { width, height, pixels: Uint8Array.from(data) }
    },
  })
  if (!read.ok) throw Error(JSON.stringify(read.error))
  const { meshes, textures, surfaces } = read.value.world
  const { positions, uvs } = meshes[0]
  for (let i = 0; i < 4; i++) {
    assert.equal(positions[3 * i], Math.fround((uvs![2 * i] - 0.5) * w))
    assert.equal(positions[3 * i + 2], Math.fround((uvs![2 * i + 1] - 0.5) * h))
  }
  const slots = surfaces[0].textures!
  assert.equal(slots.occlusion, slots.metallicRoughness)
  const pixels = (id?: string) => textures.find((t) => t.id === id)!.pixels
  const orm = pixels(slots.occlusion),
    normal = pixels(slots.normal),
    emission = pixels(slots.emissive),
    base = pixels(slots.baseColor)
  assert.equal(textures.length, 4)
  const byte = (v: number) => Math.round(v * 255)
  const srgb = (v: number) => byte(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
  for (let i = 0; i < 48; i++) {
    const v = restoreMaterial(tile, i, -1)
    const pixel = (data: Uint8Array) => [...data.slice(i * 4, i * 4 + 4)]
    assert.deepEqual(pixel(orm), [
      byte(v.occlusion),
      byte(Math.fround(v.roughness)),
      byte(v.metallic),
      255,
    ])
    assert.deepEqual(pixel(normal), [...v.normal.map((n) => byte(0.5 + 0.5 * Math.fround(n))), 255])
    assert.deepEqual(pixel(base), [...Array.from(v.color, srgb), 255])
    assert.deepEqual(pixel(emission), [0, 0, 0, 255])
  }
})
test('Unverified dimensions, stale graph revisions, incomplete data and coverage never become opaque charts', () => {
  const { file, tile, digest } = prepare('brass')
  const write = () => exportCatalogGlb(file, tile, digest, 'sample.glb')
  assert.throws(() => exportCatalogGlb(file, tile, 'old', 'sample.glb'), /Stale/)
  assert.throws(() => exportCatalogGlb(file, tile, digest, ''), /output/)
  assert.throws(() =>
    exportCatalogGlb(
      { ...file, catalog: { ...file.catalog!, extentM: null } },
      tile,
      digest,
      'sample.glb',
    ),
  )
  assert.throws(() => exportCatalogGlb(file, { ...tile, x: 1 }, digest, 'sample.glb'), /complete/)
  const cut = prepare('hessian_230')
  assert.throws(() => exportCatalogGlb(cut.file, cut.tile, cut.digest, 'cut.glb'), /cutout/)
  tile.planes[0][3] = 0.25
  assert.throws(write, /alpha/)
  tile.planes[0][3] = 1
  tile.planes[2][0] = NaN
  assert.throws(write, /finite/)
})
