import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { texture } from 'three/tsl'
import {
  materialBudget,
  materialDemand,
  materialWorld,
  mipBytes,
  parseWorld,
} from '../../../packages/engine/src/index'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import { sceneMaterials } from '../../../src/three/material-streaming'
import { collectMaterialMaps, materialMap, materialDetail } from '../../../src/three/material-sources'
import { fitFields, payload } from '../../../src/three/material-levels'

const MiB = 2 ** 20
function image(side = 256) {
  const map = new T.DataTexture(new Uint8Array(side * side * 4), side, side)
  map.generateMipmaps = true
  return map
}
function camera(z: number) {
  const camera = new T.PerspectiveCamera(45, 1, 0.01, 200)
  camera.position.z = z
  return camera
}
test('Automatic stage policy leaves the document intact and shares its ceiling with scans', () => {
  const w = parseWorld(readFileSync('examples/studio/worlds/10-brimvik.json', 'utf8'))
  assert.deepEqual(materialBudget(undefined, 136), {
    limit: 384 * MiB,
    available: 248 * MiB,
    scans: 136 * MiB,
  })
  assert.equal(materialBudget(false), undefined)
  assert.throws(() => materialBudget({ budgetMiB: 136 }, 136))
  const off = structuredClone(w)
  off.render.materialStreaming = false
  assert.equal(materialWorld(off).render.virtualGeometry?.textureBudgetMiB, undefined)
  assert.equal(off.render.virtualGeometry?.textureBudgetMiB, 136)
  assert.notEqual(materialKey(off), materialKey(w))
  assert.notEqual(sceneKey(off), sceneKey(w))
  delete w.render.virtualGeometry!.textureBudgetMiB
  assert.equal(materialWorld(w).render.virtualGeometry?.textureBudgetMiB, 136)
  for (const invalid of [
    true,
    0,
    'false',
    { budgetMiB: -1 },
    { budgetMiB: 1.1 },
    { budgetMiB: 0 },
    { other: 1 },
  ]) {
    w.render.materialStreaming = invalid as false
    assert.throws(() => parseWorld(JSON.stringify(w)))
  }
  assert.equal(materialDemand(100, 128, false), 0)
  assert.equal(materialDemand(100, 128, true), 100)
})
test('Ordinary PBR slots automatically coalesce, fade, release and return sources on disposal', async () => {
  const scene = new T.Scene(),
    map = image(),
    normal = image(),
    arm = image()
  const mat = new T.MeshStandardMaterial({
    map,
    normalMap: normal,
    roughnessMap: arm,
    metalnessMap: arm,
    aoMap: arm,
  })
  const key = mat.customProgramCacheKey,
    original = map.source
  const mesh = new T.Mesh(new T.BoxGeometry(), mat)
  scene.add(mesh, mesh.clone())
  const pool = sceneMaterials(scene)!
  assert.equal(pool.stats.groups, 1)
  assert.equal(pool.stats.pinned, 3 * mipBytes(128))
  const update = async (z: number, t: number, still = false) => {
    pool.update(camera(z), 720, t, still)
    await pool.idle()
  }
  await update(100, 0)
  await update(100, 20)
  await update(3, 40)
  await update(3, 60)
  await update(3, 150)
  assert.equal(pool.states[0].highWeight, 0.5)
  await update(3, 240)
  assert.equal(pool.stats.high, 1)
  assert.equal(pool.stats.reserved, 3 * (mipBytes(256) + mipBytes(128)))
  scene.visible = false
  await update(3, 260, true)
  await update(3, 280, true)
  assert.equal(pool.stats.reserved, pool.stats.pinned)
  pool.dispose()
  assert.equal(map.source, original)
  assert.equal(mat.customProgramCacheKey, key)
  assert.ok(!('normalNode' in mat))
})
test('Mixed materials, TSL fields and maps shared with an opt-out keep their original bindings', () => {
  const scene = new T.Scene(),
    shared = image(),
    unique = image(),
    fixed = image()
  const a = new T.MeshBasicMaterial({ map: shared, alphaMap: unique })
  const b = new T.MeshStandardMaterial({ map: shared })
  b.userData.materialStreaming = false
  const c = new T.NodeMaterial()
  const photo = new T.Texture({ width: 512, height: 512 })
  c.colorNode = texture(photo)
  scene.add(
    new T.Mesh(new T.BoxGeometry(), [a, b, c]),
    new T.Points(new T.BufferGeometry(), new T.PointsMaterial({ map: fixed })),
  )
  const pool = sceneMaterials(scene)!
  assert.equal(pool.stats.groups, 2)
  assert.equal(pool.stats.fields, 1)
  assert.equal(shared.image.width, 256)
  assert.equal(unique.image.width, 128)
  assert.equal(fixed.image.width, 128)
  pool.dispose()
  assert.equal(unique.image.width, 256)
  assert.equal(sceneMaterials(scene, false), undefined)
})
test('Packed layers downsample inside their budget while preserving independent channels', () => {
  const maps = new Set<T.Texture>()
  const array = new T.DataArrayTexture(new Uint8Array(4 * 8 * 8 * 2), 8, 8, 2)
  array.generateMipmaps = true
  array.image.data!.set([240, 80, 40, 0])
  collectMaterialMaps(maps, () => {
    materialMap(array)
    collectMaterialMaps(undefined, () => materialMap(image()))
    materialMap(array)
  })
  const src = array.source
  const fit = fitFields(maps, mipBytes(4) * 2)
  assert.equal(fit.count, 1)
  assert.equal(fit.reduced, 1)
  assert.equal(fit.bytes, payload(array))
  assert.deepEqual([...array.image.data!.slice(0, 4)], [60, 20, 10, 0])
  fit.dispose()
  assert.equal(array.source, src)
})
test('A failed photo keeps its base and cannot spin a paused capture', async (t) => {
  t.mock.method(console, 'warn', () => {})
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  const scene = new T.Scene(),
    map = image(64)
  materialDetail(map, { url: 'missing.jpg', width: 512, height: 512 })
  scene.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ map })))
  const pool = sceneMaterials(scene)!
  pool.update(camera(2), 720, 0, true)
  await pool.idle()
  pool.update(camera(2), 720, 10, true)
  assert.equal(pool.stats.pending, 0)
  assert.equal(pool.stats.failed, 1)
  assert.equal(pool.stats.reserved, pool.stats.pinned)
  assert.equal(pool.stats.high, 0)
  pool.dispose()
})
