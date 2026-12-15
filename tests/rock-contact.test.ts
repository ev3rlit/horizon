import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import { travellingContacts } from '../src/three/occlusion'
import type { Boulder } from '../src/engine/rocks'

test('A rock far from the original focus keeps its contact through a cell boundary, edit and seek', () => {
  const field = travellingContacts(vec3(0), float(0))
  const eye = new Vector3(1000.01, 20, -500)
  const stones: Boulder[] = [
    { id: 'ridge/1', center: [997, 0, -496], scale: [8, 4, 4], yaw: 0, tilt: 0 },
    { id: 'talus/2', center: [1002, 0, -494], scale: [2, 1, 1], yaw: 0, tilt: 0 },
  ]
  const at = (x: number, z: number) => {
    const { map, center } = field
    const n = map.image.width
    const u = Math.floor(n * ((x - center.x) / 128 + 0.5)),
      v = Math.floor(n * ((z - center.y) / 128 + 0.5))
    return Number(map.image.data![v * n + u])
  }
  field.track(eye, stones)
  const version = field.map.version
  const near = at(999, -495)
  assert.ok(near > 40)
  assert.ok(at(1002, -494) > 150)
  eye.x += 0.5
  field.track(eye, stones)
  assert.equal(field.map.version, version)
  eye.x = 999.99
  field.track(eye, stones)
  assert.ok(field.map.version > version)
  assert.equal(at(999, -495), near)
  field.track(eye, stones.slice(0, 1))
  assert.equal(at(1002, -494), 0)
  field.track(eye, undefined)
  assert.equal(at(999, -495), 0)
  field.track(eye, stones)
  assert.equal(at(999, -495), near)
  assert.ok(at(999, -496) > at(997, -494))
  field.track(eye, [{ ...stones[0], yaw: Math.PI / 2 }])
  assert.ok(at(999, -496) < at(997, -494))
  field.track(eye, [{ ...stones[0], scale: [4, 4, 8] }])
  assert.ok(at(999, -496) < at(997, -494))
  field.dispose()
})
