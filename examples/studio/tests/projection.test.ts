import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Vector3, Raycaster, Vector2, PerspectiveCamera } from 'three'
import {
  evaluate,
  compileProjection,
  compileProjectionResult,
  orthographic,
  perspective,
  projection,
  parseWorld,
  serializeWorld,
  override,
  world,
} from '../../../packages/engine/src/index'
import { createCamera, applyProjection, pixelScale } from '../../../packages/scene/src/camera'
import { sceneKey, materialKey } from '../../../src/three/scene-key'

test('world projection composes, survives JSON and invalidates captured stages', () => {
  const base = parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
  assert.equal(base.projection, undefined)
  const map = world('Map', base, projection(orthographic(16)))
  const zoom = world('Zoom', map, override(projection(orthographic(8))))
  assert.deepEqual(parseWorld(serializeWorld(zoom)).projection, orthographic(8))
  assert.deepEqual(map.projection, orthographic(16))
  assert.deepEqual(evaluate(zoom, 1).projection, orthographic(8))
  assert.deepEqual(base.camera, zoom.camera)
  for (const key of [sceneKey, materialKey]) {
    assert.notEqual(key(base), key(map))
    assert.notEqual(key(zoom), key(map))
  }
  assert.throws(() => world('Broken', base, projection(orthographic(0))))
})
test('parallel rays preserve scale at depth and on a portrait resize', () => {
  const plan = compileProjection(orthographic(16), 2, { near: 0, far: 100 })
  assert.ok(Object.isFrozen(plan.projection))
  const camera = createCamera(plan)
  assert.equal(pixelScale(camera, 800), 50)
  for (const depth of [1, 10, 99]) {
    const p = new Vector3(8, 4, -depth).project(camera)
    assert.deepEqual([p.x, p.y], [0.5, 0.5])
  }
  const a = new Raycaster(),
    b = new Raycaster()
  a.setFromCamera(new Vector2(-1, 0), camera)
  b.setFromCamera(new Vector2(1, 0), camera)
  assert.ok(a.ray.direction.equals(b.ray.direction))
  assert.equal(a.ray.origin.distanceTo(b.ray.origin), 32)
  applyProjection(camera, compileProjection(orthographic(16), 0.5))
  assert.equal(new Vector3(4, 8, -10).project(camera).x, 1)
  assert.throws(() => applyProjection(camera, compileProjection(perspective(45), 1)))
  assert.equal(pixelScale(camera, 800), 50)
})
test('the legacy perspective matrix and distance scaling are preserved', () => {
  const camera = createCamera(compileProjection(perspective(55), 1.6))
  const reference = new PerspectiveCamera(55, 1.6, 0.8, 60000)
  assert.deepEqual(camera.projectionMatrix.elements, reference.projectionMatrix.elements)
  const x = (d: number) => new Vector3(1, 0, -d).project(camera).x
  assert.equal(x(2), x(4) * 2)
})
test('invalid apertures and clipping planes fail before changing a camera', () => {
  for (const v of [0, -1, NaN, Infinity]) {
    assert.equal(compileProjectionResult(orthographic(v), 1).ok, false)
    assert.equal(compileProjectionResult(orthographic(2), v).ok, false)
    assert.equal(compileProjectionResult(perspective(v), 1).ok, false)
  }
  assert.equal(compileProjectionResult(perspective(180), 1).ok, false)
  assert.equal(compileProjectionResult(perspective(45), 1, { near: 0, far: 10 }).ok, false)
  assert.equal(compileProjectionResult(orthographic(10), 1, { near: 2, far: 2 }).ok, false)
  assert.equal(compileProjectionResult(orthographic(10), 1, { near: 2, far: 1 }).ok, false)
})
