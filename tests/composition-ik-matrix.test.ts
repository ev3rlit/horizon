import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3, Quaternion } from 'three'
import {
  compileRig,
  constrain,
  drive,
  joint,
  offset,
  skeleton,
  slide,
  space,
  turn,
  clip,
  channel,
  track,
  keyframe,
  twoBone,
  reach,
  rig,
  type JointTransform,
} from '../packages/engine/src/animation'
import { quantity } from '../packages/engine/src/units'
import { seconds, type Result } from '../packages/engine/src/composition'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const point = (joint: JointTransform) => new Vector3(...joint.position)
const spin = (joint: JointTransform) => new Quaternion(...joint.rotation)
const scene = space('Lathe', 'm')
const sweep = clip(
  channel(
    'sweep',
    track('deg', keyframe(seconds(0), quantity('deg', 0)), keyframe(seconds(1), quantity('deg', 360))),
  ),
)
const rotation = turn([1, -3, 2], drive('sweep', 'deg'))

test('Strict reach accepts a rotated link pair at both exact tangencies across units and scales', (t) => {
  let samples = 0,
    rejected = 0,
    drift = 0
  for (const scale of [1e-150, 0.001, 0.162, 1, 1e150]) {
    for (const multiple of [0, 1, 2, 3]) {
      const ratio = multiple === 1 || multiple === 3 ? 2 : 1
      const body = skeleton(
        scene,
        joint('Hub', null, rotation),
        joint('Hinge', 'Hub', offset('m', ratio * scale, 0, 0)),
        joint('Nib', 'Hinge', offset('m', scale, 0, 0)),
        joint('Spot', null, offset('m', multiple * scale, 0, 0)),
      )
      const plan = compileRig(
        constrain(rig(body, sweep), reach(twoBone('Hub', 'Hinge', 'Nib', 'y'), 'Spot')),
      )
      for (let i = 0; i < 90; i++) {
        const result = plan.trace(i / 100)
        samples++
        if (!result.ok) {
          rejected++
          continue
        }
        const { Hinge, Nib } = result.value.pose.joints
        const elbow = multiple ? [ratio * scale, 0, 0] : [0, scale, 0]
        for (let n = 0; n < 3; n++)
          drift = Math.max(drift, Math.abs((Hinge.position[n] - elbow[n]) / scale))
        assert.deepEqual(Nib.position, [scale * multiple, 0, 0])
        assert.equal(result.value.constraints[0].status, 'reached')
      }
    }
  }
  t.diagnostic(JSON.stringify({ samples, rejected, drift }))
  assert.equal(rejected, 0)
  assert.ok(drift < 1e-13)
})

test('Off-axis IK tracks a moving wrist and its attachments against independent Three.js vectors and rotations', (t) => {
  const pole = [-0.2, 1, 0.3] as const
  const shoulder = [0.015, -0.42, 0.049] as const
  const forearm = [0.009, -0.348, -0.032] as const
  const collider = [0.12, 0.09, -0.05] as const
  const body = skeleton(
    scene,
    joint('Base', null, offset('m', 0.111, 0.933, -0.013), turn('y', drive('sweep', 'deg'))),
    joint('Hub', 'Base', offset('m', 0.015, 0.034, 0.022), rotation),
    joint('Hinge', 'Hub', offset('m', ...shoulder), turn('x', drive('sweep', 'deg'))),
    joint('Nib', 'Hinge', offset('m', ...forearm), turn('z', quantity('deg', 38))),
    joint('Glove', 'Nib', offset('m', ...collider)),
    joint(
      'Goal',
      null,
      offset('m', 0.2, 0.68, -0.53),
      turn([0.7, -0.04, 0.1], drive('sweep', 'deg')),
      slide([0, 0, 1], quantity('m', 0.57)),
    ),
  )
  const base = rig(body, sweep)
  const link = twoBone('Hub', 'Hinge', 'Nib', pole)
  const plan = compileRig(constrain(base, reach(link, 'Goal', 'clamp')))
  const fk = compileRig(base)
  const buffer = plan.createBuffer()
  const a = new Vector3(...shoulder).length(),
    b = new Vector3(...forearm).length()
  const stats = { samples: 0, reached: 0, clamped: 0, error: 0, basis: 0, maxLengthError: 0 }
  const match = (joint: JointTransform, p: Vector3, q: Quaternion) => {
    stats.error = Math.max(stats.error, p.distanceTo(point(joint)))
    for (const dir of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]) {
      const v = new Vector3(...dir)
      stats.basis = Math.max(
        stats.basis,
        v.clone().applyQuaternion(spin(joint)).distanceTo(v.applyQuaternion(q)),
      )
    }
  }
  for (let k = 0; k < 3600; k++) {
    const time = ((k * 157) % 3600) / 3600
    const direct = take(fk.read(time)).joints
    const {
      pose: { joints },
      constraints: [result],
    } = take(plan.trace(time))
    const root = point(direct.Hub)
    const normal = point(direct.Goal).sub(root)
    const requested = normal.length()
    normal.normalize()
    const d = Math.min(Math.max(requested, Math.abs(a - b)), a + b)
    const angle = d === a + b ? 0 : d === a - b ? 0 : Math.acos((a * a + d * d - b * b) / (2 * a * d))
    const axis = normal
      .clone()
      .cross(new Vector3(...pole))
      .normalize()
    const first = normal.clone().applyAxisAngle(axis, angle).normalize()
    const hinge = root.clone().addScaledVector(first, a)
    const target = root.clone().addScaledVector(normal, d)
    const second = target.clone().sub(hinge).normalize()
    const delta1 = new Quaternion().setFromUnitVectors(point(direct.Hinge).sub(root).normalize(), first)
    const delta2 = new Quaternion()
      .setFromUnitVectors(
        point(direct.Nib).sub(point(direct.Hinge)).normalize().applyQuaternion(delta1),
        second,
      )
      .multiply(delta1)
    match(joints.Hub, root, spin(direct.Hub).premultiply(delta1))
    match(joints.Hinge, hinge, spin(direct.Hinge).premultiply(delta2))
    const wrist = spin(direct.Nib).premultiply(delta2)
    match(joints.Nib, target, wrist)
    match(joints.Glove, new Vector3(...collider).applyQuaternion(wrist).add(target), wrist)
    stats.maxLengthError = Math.max(
      stats.maxLengthError,
      Math.abs(point(joints.Nib).distanceTo(point(joints.Hinge)) - b),
      Math.abs(point(joints.Hinge).distanceTo(root) - a),
    )
    stats.samples++
    stats[result.status]++
    assert.equal(result.status, d === requested ? 'reached' : 'clamped')
    assert.deepEqual(joints.Goal, direct.Goal)
    take(plan.readInto(buffer, time))
    for (const [i, id] of buffer.order.entries()) {
      assert.deepEqual([...buffer.positions.subarray(i * 3, i * 3 + 3)], joints[id].position)
      assert.deepEqual([...buffer.rotations.subarray(i * 4, i * 4 + 4)], joints[id].rotation)
    }
  }
  t.diagnostic(JSON.stringify(stats))
  assert.ok(stats.reached > 0 && stats.clamped > 0)
  assert.ok(stats.error < 1e-11 && stats.basis < 1e-10 && stats.maxLengthError < 1e-13)
})

test('A real miss remains outside even when a limb is measured on a tiny scale', () => {
  for (const scale of [1e-150, 0.000001, 1, 1e150]) {
    for (const ratio of [1 - 1e-12, 3 + 1e-12]) {
      const body = skeleton(
        scene,
        joint('Hub', null, rotation),
        joint('Hinge', 'Hub', offset('m', 2 * scale, 0, 0)),
        joint('Nib', 'Hinge', offset('m', scale, 0, 0)),
        joint('Spot', null, offset('m', ratio * scale, 0, 0)),
      )
      const plan = compileRig(
        constrain(rig(body, sweep), reach(twoBone('Hub', 'Hinge', 'Nib', 'y'), 'Spot')),
      )
      const result = plan.read(0.234)
      if (result.ok) assert.fail('expected an unreachable joint')
      assert.equal(result.error.code, 'animation.unreachable')
    }
  }
})
