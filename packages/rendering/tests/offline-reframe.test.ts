import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/render'
import { standardMaterial } from '../src/features'
import { boxMesh, type RenderScene } from '../src/host'
import * as offline from '../src/offline'
import { dataOf } from '../src/offline/frame'

const scene: RenderScene = {
  camera: { position: [0, 0, 5], rotation: [0, 0, 0, 1], near: 0.1, fov: 1, aperture: 2 },
  size: [24, 16],
  document: render.define('test.camera', standardMaterial('paint')),
  world: {
    id: 'box',
    revision: 0,
    environment: { gain: 2 },
    lights: [],
    textures: [],
    meshes: [boxMesh('box')],
    surfaces: [{ id: 'paint', program: 'paint' }],
    instances: [{ id: 'subject', mesh: 'box', surface: 'paint', position: [0, 0, 0] }],
  },
}
const lens = { sensorHeightM: 0.024, focusM: 4 }
test('a new observation shares private meshes, matches a fresh freeze and updates the single clock', () => {
  let calls = 0
  const base = offline.freezeFrame(
    {
      ...scene,
      at() {
        calls++
        return {}
      },
    },
    {
      time: 0,
      frame: 0,
      shutter: 2,
      lens,
      inputs: { 'time.seconds': 0 },
    },
  )
  const position: [number, number, number] = [1, 1, 4]
  const camera = { ...scene.camera, position }
  const next = offline.reframeFrame(base, { camera, time: 1, frame: 24 })
  const fresh = offline.freezeFrame(
    { ...scene, camera },
    { time: 1, frame: 24, lens, inputs: { 'time.seconds': 1 } },
  )
  position[0] = 99
  assert.equal(calls, 1)
  assert.deepEqual(next, fresh)
  assert.equal(next.sourceKey, base.sourceKey)
  assert.notEqual(next.viewKey, base.viewKey)
  assert.equal(dataOf(next).scene.world.meshes, dataOf(base).scene.world.meshes)
  assert.deepEqual(offline.captureFrame(next), offline.captureFrame(fresh))
  assert.deepEqual(offline.restoreFrame(offline.captureFrame(next)), fresh)
  assert.equal(offline.captureFrame(base).scene.world.environment['time.seconds'], 0)
  const moved = offline.reframeFrame(next, { camera: scene.camera, time: 0, frame: 0, shutter: 2 })
  assert.deepEqual(moved, base)
})
test('changing the observation validates its clock, camera and inherited lens', () => {
  const base = offline.freezeFrame(scene, { time: 0, lens })
  const view = { time: 1, frame: 1, camera: scene.camera }
  for (const edit of [
    { frame: 0.5 },
    { time: NaN },
    { time: -1 },
    { shutter: -1 },
    { camera: { ...scene.camera, near: 0 } },
    { camera: { ...scene.camera, aperture: 0 } },
  ]) {
    assert.throws(() => offline.reframeFrame(base, { ...view, ...edit }))
  }
  assert.throws(() => offline.reframeFrame({ ...base }, view))
})
