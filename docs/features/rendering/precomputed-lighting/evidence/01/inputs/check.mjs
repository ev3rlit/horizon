// Run at repository root with node --import tsx <this file>. CPU only, no submission.
import assert from 'node:assert/strict'
import * as offline from '@everlight/rendering/offline'
import * as scan from '../../../../../../../examples/rendering/spatial-scan/offline.ts'
import { scans } from '../../../../../../../examples/rendering/spatial-scan/scans.ts'
import { defaults } from '../../../../../../../examples/rendering/spatial-scan/render.ts'
import { scanSizes } from '../../../../../../../examples/rendering/spatial-scan/native.ts'
// Internal read-only probes distinguish snapshot storage reuse from matching public keys.
// linkFrame evaluates a material at a synthetic point, not a camera pixel.
import { dataOf, linkFrame } from '../../../../../../../packages/rendering/src/offline/frame.ts'

const emit = (row) => console.log(JSON.stringify(row))
const cases = [
  [0, false, [1080, 1920], 'gain', 1, 0],
  [1, false, [1920, 1080], 'sunSide', 1, -1],
  [0, false, scanSizes[0], 'gain', 1, 0],
  [1, false, scanSizes[1], 'sunSide', 1, -1],
  [1, true, scanSizes[2], 'seam', 6500, 0],
]
const facts = (world, document) => {
  const triangles = new Map(world.meshes.map((m) => [m.id, m.indices.length / 3]))
  return {
    id: document.id,
    revision: world.revision,
    instances: world.instances.length,
    trianglesBeforeCulling: world.instances.reduce((n, i) => n + triangles.get(i.mesh), 0),
    materials: document.materials.length,
    lights: world.lights.length,
    cutouts: world.surfaces.filter((s) => s.alphaCutoff !== undefined).map((s) => s.id),
  }
}
function shade(frame, id) {
  const surface = dataOf(frame).scene.world.surfaces.find((s) => s.id === id)
  const p = id === 'scale' ? [0, 72, -60] : [0, 14, 0]
  const hit = { surface, position: p, rest: p, normal: [0, 1, 0], uv: [0, 0], edgeM: 0 }
  const { alpha, emission } = linkFrame(frame).shade(hit, 0.0005)
  return { alpha, emission }
}

for (const [shot, detail, size, key, on, off] of cases) {
  const player = scan.scanPlayback()
  const camera = scans[shot].camera(size[0] / size[1], 0, 0, 1, 0, detail)
  const options = { detail, size, time: 7.68, travel: 0, [key]: on }
  // Explicit frame only enables scanPlayback's reuse branch. Keep the still itself unindexed.
  const still = player(shot, options)
  const start = player(shot, { ...options, frame: 0 })
  const moved = player(shot, { ...options, frame: 1, dx: 0.1 })
  const edit = player(shot, { ...options, frame: 0, [key]: off })
  const undo = player(shot, { ...options, frame: 0 })
  const original = dataOf(still).scene
  const changed = dataOf(edit).scene
  const world = (f) => dataOf(f).scene.world
  assert.deepEqual(original.camera, { ...camera, aperture: 2, iso: 120, shutter: 1 / 32 })
  assert.deepEqual(original.camera, changed.camera)
  assert.equal(start.sourceKey, moved.sourceKey)
  assert.notEqual(start.viewKey, moved.viewKey)
  assert.equal(start.sourceKey === edit.sourceKey, key === 'gain')
  assert.notEqual(start.viewKey, edit.viewKey)
  assert.deepEqual(undo, start)
  assert.equal(world(start).revision, world(edit).revision)
  assert.equal(world(start).meshes, world(moved).meshes)
  assert.notEqual(world(start).meshes, world(edit).meshes)
  assert.notEqual(world(start).meshes, world(undo).meshes)
  function sample(f) {
    return key === 'sunSide' ? world(f).lights[0].direction : shade(f, key === 'gain' ? 'scale' : 'seam')
  }
  const values = [start, edit, undo].map(sample)
  assert.deepEqual(values[0], values[2])
  assert.notDeepEqual(values[0], values[1])
  if (key === 'gain')
    assert.deepEqual(
      values.map((v) => v.alpha),
      [1, 0, 1],
    )
  if (key === 'sunSide')
    assert.deepEqual(
      values.map((v) => v[0]),
      [-0.76, 0.76, -0.76],
    )
  if (key === 'seam') {
    assert.deepEqual(
      values.map((v) => v.alpha),
      [1, 1, 1],
    )
    assert.deepEqual(
      values.map((v) => v.emission[0]),
      [6500, 0, 6500],
    )
  }
  // Evaluation of project.tsx's sizing expression for a hypothetical CSS box at DPR 1.
  const ratio = Math.min(1, Math.sqrt(2600000 / (size[0] * size[1])))
  const liveGrid = size.map((n) => Math.max(2, Math.round(n * ratio)))
  emit({
    size,
    liveGridAtCssSizeDpr1: liveGrid,
    key,
    stillSource: still.sourceKey,
    stillView: still.viewKey,
    stillEditView: scan.scanFrame(shot, { ...options, [key]: off }).viewKey,
    editSource: edit.sourceKey,
    indexedView: start.viewKey,
    editView: edit.viewKey,
    restored: true,
    reuseMeshesOnMoveEditUndo: [true, false, false],
    revision: original.world.revision,
    values,
  })
}

const manual = scan.scanPlayback()
const implicit = manual(0, { frame: 60 })
const explicit = manual(0, { frame: 60, time: 60 / 60 })
assert.equal(implicit.time, 2.5)
assert.equal(explicit.time, 1)
assert.notDeepEqual(dataOf(implicit).scene.camera, dataOf(explicit).scene.camera)
emit({
  frame: 60,
  timeIfOmitted: implicit.time,
  timeAt60: explicit.time,
  liveStartPhase: defaults.phase,
})

for (const shot of [0, 1]) {
  const sample = scans[shot]
  const still = scan.scanFrame(shot, { time: 7.68, travel: 0 })
  const { scene, options } = dataOf(still)
  const preview = await offline.output(still, offline.realtime())
  const liveWorld = sample.world(false)
  const filmWorld = sample.world(true)
  const proxy = shot === 0 ? 'atmosphere' : 'sky'
  const instances = (w) => w.instances.filter((i) => i.surface === proxy).length
  assert(instances(liveWorld) > 0 && instances(filmWorld) > 0 && instances(scene.world) === 0)
  assert.equal(preview.sourceKey, still.sourceKey)
  assert.equal(preview.viewKey, still.viewKey)
  assert.equal(preview.scene.world.environment['time.seconds'], undefined)
  assert.equal(preview.time, still.time)
  assert(preview.scene.document.features.some((f) => f.id === 'atmosphere'))
  emit({
    shot: sample.id,
    live: facts(liveWorld, sample.document),
    film: facts(filmWorld, sample.film),
    frozen: facts(scene.world, scene.document),
    realtime: facts(preview.scene.world, preview.scene.document),
    proxyInstances: [liveWorld, filmWorld, scene.world].map(instances),
    height: options.heights[0],
    sky: options.sky,
  })
  if (shot === 0) {
    const dark = offline.captureFrame(still)
    dark.options.sky = { horizon: [0, 0, 0], zenith: [0, 0, 0] }
    const alternate = offline.restoreFrame(dark)
    assert.notEqual(still.sourceKey, alternate.sourceKey)
    assert.notEqual(still.viewKey, alternate.viewKey)
    const unlit = await offline.output(alternate, offline.realtime())
    assert.deepEqual(unlit.scene, preview.scene)
    assert.equal(unlit.time, preview.time)
    emit({
      changedOnly: 'options.sky',
      sourceChanged: true,
      viewChanged: true,
      sameRasterSceneAndTime: true,
    })
  }
}
