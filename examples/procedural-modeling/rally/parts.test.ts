import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { Car, base, edited, joints, pi } from './parts'
import { wheels } from './wheels'
import { modelWorld } from '../../../packages/rendering/src/host'
test('Steering carries the hub and caliper, rolling carries only the hub', () => {
  const a = { ...base, steer: 0.55, travel: 20 }
  const j = joints(a),
    k = joints({ ...a, roll: pi / 2 })
  const p = new Vector3(0, 0.326, 0),
    hub = 'LeftFrontHub'
  assert.deepEqual(j.get('LeftFrontKnuckle'), k.get('LeftFrontKnuckle'))
  assert.ok(
    new Vector3().setFromMatrixPosition(j.get(hub)!).distanceTo(new Vector3(-0.77, 0.346, 1.21)) < 1e-9,
  )
  assert.ok(
    Math.abs(
      p
        .clone()
        .applyMatrix4(j.get(hub)!)
        .distanceTo(p.applyMatrix4(k.get(hub)!)) -
        0.326 * Math.SQRT2,
    ) < 1e-9,
  )
  assert.throws(() => joints({ ...a, travel: 31 }))
})
test('All wheels reuse the tire through steering, stroke, roll and a door opening', () => {
  const car = new Car(base)
  wheels(car)
  const a = car.artifact(),
    b = car.artifact({ ...edited, wideRim: false, flare: 0 })
  assert.equal(a.instances.filter((i) => i.part.endsWith('Tire')).length, 4)
  for (const [i, m] of a.meshes.entries()) assert.equal(m, b.meshes[i])
  assert.equal(a.meshes.filter((m) => m.id.endsWith('Tire')).length, 1)
  assert.equal(modelWorld(b).instances.length, b.instances.length)
})
