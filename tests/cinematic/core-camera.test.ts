import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraAt } from '../../packages/engine/src/time.js'
import { setKey } from '../../packages/engine/src/shot.js'
import { compileProjection } from '../../packages/engine/src/projection.js'
import type { World } from '../../packages/engine/src/world.js'
import { fromWorldPose, project, defineRig, library, toRenderCamera } from 'everlight-engine/camera'
import { compile, derive } from 'everlight-engine/cinematic'
import { get, scene, presets } from './fixture.js'

test('P2-A · world key editing and interpolation feed the same vertical aperture and projected target', () => {
  const keys: World['camera'] = [
    { at: 0, eye: [0, 1, 5], target: [0, 1, 0], fov: 60 },
    { at: 2, eye: [0, 3, 8], target: [1, 1, 0], fov: 80 },
  ]
  setKey(keys, 1, { eye: [2, 1, 6], target: [0, 2, 0], fov: 45 })
  for (const time of [0, 0.5, 1, 1.75, 2]) {
    const world = cameraAt(keys, time)
    const gate = compileProjection({ kind: 'perspective', fov: world.fov }, 2, { near: 0.5, far: 80 })
    const pose = get(fromWorldPose(world, gate.near, gate.far))
    const camera = toRenderCamera(pose)
    assert('fov' in camera && camera.fov !== undefined)
    assert(Math.abs(Math.tan(camera.fov / 2) * camera.near - gate.top) < 1e-12)
    const pixel = get(project(pose, world.target, 800, 400))
    assert(pixel.visible && Math.abs(pixel.x - 400) < 1e-9 && Math.abs(pixel.y - 200) < 1e-9)
    world.eye[0] += 2
    assert.notDeepEqual(pose.position, world.eye)
  }
  const pose = cameraAt(keys, 1)
  assert(!fromWorldPose({ ...pose, target: pose.eye }).ok)
  assert(!fromWorldPose({ ...pose, fov: 180 }).ok)
  assert(!fromWorldPose(pose, 9, 1).ok)
})
test('P0-A · camera definitions compose into the cinematic plan without a production package', () => {
  const replacement = defineRig('player', {
    mode: 'follow',
    offset: [0, 1, 4],
    damping: 0,
    verticalRad: 1,
  })
  const plan = get(compile(get(derive(scene, 'eye', replacement)), library(presets, replacement)))
  assert.deepEqual(get(plan.inspect(0)).definition, replacement)
})
