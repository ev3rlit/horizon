import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3, Quaternion } from 'three'
import { motion } from './camera'
import { decodeEnvironment } from './environment'
import { readFileSync } from 'node:fs'
import { photoWorld } from './photography'
import { base } from './parts'
import { buildV4 } from './car'

test('The entire driving frustum fits the studio and reflections fade outside their physical box', async () => {
  const car = buildV4()
  const env = await decodeEnvironment(
    'studio',
    readFileSync(new URL('./lighting/studio.rgba16f.gz', import.meta.url)),
  )
  const make = photoWorld(env)
  const world = make(car, car.artifact(), base, 'studio')
  const probe = world.probes![0]
  assert.deepEqual(probe.minimum, [-5, 0, -5])
  assert.deepEqual(probe.maximum, [5, 4, 5])
  const slab = world.meshes.find((m) => m.id === 'slab')!
  const positions = slab.positions
  let height = 0,
    radius = 0
  for (let j = 0; j < positions.length; j += 3) {
    height = Math.max(height, positions[j + 1])
    radius = Math.max(radius, Math.hypot(positions[j], positions[j + 2]))
  }
  let highest = 0
  for (let i = 0; i < 600; i++) {
    const { camera } = motion(i)
    const [x, y, z] = camera.position
    const r = Math.hypot(x, z)
    assert.ok(r < radius)
    const top = Math.tan(camera.fov / 2)
    for (const k of [-1, -0.5, 0, 0.5, 1]) {
      const v = new Vector3(((k * 16) / 9) * top, top, -1).applyQuaternion(
        new Quaternion(...camera.rotation),
      )
      const a = v.x ** 2 + v.z ** 2,
        b = x * v.x + z * v.z
      const t = (Math.sqrt(b * b + a * (radius * radius - r * r)) - b) / a
      highest = Math.max(highest, y + t * v.y)
    }
  }
  assert.ok(highest + 0.05 < height, JSON.stringify({ highest, height }))
  assert.ok((probe.fade ?? 0) > 0 && (probe.fade ?? 0) < radius - probe.maximum[2])
  assert.equal(make(car, car.artifact(), base, 'outdoor').probes, undefined)
})
