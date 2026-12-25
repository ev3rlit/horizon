import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3, Quaternion } from 'three'
import {
  compileSkeleton,
  drive,
  joint,
  offset,
  skeleton,
  slide,
  space,
  turn,
  type JointTransform,
  type Joint,
} from '../../../packages/engine/src/animation'
import { quantity } from '../../../packages/engine/src/units'
import type { Result } from '../../../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const ones = new Vector3(1, 1, 1)
function compare() {
  let position = 0,
    basis = 0,
    norm = 0,
    count = 0
  return {
    read(joint: JointTransform, matrix: Matrix4) {
      const p = new Vector3(...joint.position)
      const q = new Quaternion(...joint.rotation)
      const actual = new Matrix4().compose(p, q, ones)
      for (let i = 0; i < 12; i++)
        basis = Math.max(basis, Math.abs(actual.elements[i] - matrix.elements[i]))
      position = Math.max(position, p.distanceTo(new Vector3().setFromMatrixPosition(matrix)))
      norm = Math.max(norm, Math.abs(q.length() - 1))
      count++
    },
    report() {
      const result = { count, position, basis, norm }
      assert.ok(position < 1e-10 && basis < 1e-11 && norm < 1e-14, JSON.stringify(result))
      return result
    },
  }
}
const stage = space('Explorer', 'm')
const translation = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z)
const turnX = (r: number) => new Matrix4().makeRotationX(r)
const turnY = (r: number) => new Matrix4().makeRotationY(r)
const turnZ = (r: number) => new Matrix4().makeRotationZ(r)
const radians = (n: number) => quantity('rad', n)
const metres = (n: number) => quantity('m', n)

test('Surveyed first-person limb lengths survive 2,400 frames of turns, stride, translation and independent left and right loading', (t) => {
  // Local centres from the two leg tubes in examples/studio/meridian/walker.ts.
  // The reference world matrices come from a different math library.
  const legs = [-1, 1].flatMap((s) => {
    const side = s < 0 ? 'Left' : 'Right'
    return [
      joint(
        side + 'Ankle',
        side + 'Knee',
        offset('m', s * 0.009, -0.348, -0.032),
        turn('x', drive(`${side}Tilt`, 'rad')),
      ),
      joint(
        side + 'Knee',
        side + 'Hip',
        offset('m', s * 0.015, -0.42, 0.049),
        turn('x', drive(`${side}Bend`, 'deg')),
      ),
      joint(
        side + 'Hip',
        'Body',
        offset('m', s * 0.111, 0.933, -0.013),
        turn('z', drive('slope', 'rad')),
        turn('x', drive(`${side}Swing`, 'rad')),
      ),
    ]
  })
  const body = joint(
    'Body',
    null,
    slide('z', drive('forward', 'm')),
    slide('y', drive('bob', 'm')),
    turn('y', drive('heading', 'rad')),
  )
  const plan = compileSkeleton(skeleton(stage, legs, body))
  const oracle = compare()
  for (let frame = 0; frame < 2400; frame++) {
    const d = frame * 0.03125,
      phase = (d * Math.PI) / 0.84
    const heading = d * 0.2,
      slope = 0.04 * Math.sin(phase * 0.5),
      bob = 0.02 * Math.cos(2 * phase)
    const degrees = (n: number) => quantity('deg', n)
    const swing = 0.38 * Math.cos(phase)
    const left = 11 + 55 * Math.max(0, -Math.sin(phase))
    const right = 11 + 55 * Math.max(0, Math.sin(phase))
    const poses = {
      heading: radians(heading),
      slope: radians(slope),
      forward: metres(d),
      bob: metres(bob),
      LeftSwing: radians(-swing),
      LeftBend: degrees(left),
      LeftTilt: radians(swing - (left * Math.PI) / 180),
      RightSwing: radians(swing),
      RightBend: degrees(right),
      RightTilt: radians(-swing - (right * Math.PI) / 180),
    }
    const root = translation(0, bob, d).multiply(turnY(heading))
    const matrix: Record<string, Matrix4> = { Body: root }
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'Left' : 'Right'
      const swing = s * 0.38 * Math.cos(phase),
        bend = 11 + 55 * Math.max(0, s * Math.sin(phase)),
        tilt = -swing - (bend * Math.PI) / 180
      const hip = root
        .clone()
        .multiply(translation(0.111 * s, 0.933, -0.013))
        .multiply(turnZ(slope))
        .multiply(turnX(swing))
      const knee = hip
        .clone()
        .multiply(translation(0.015 * s, -0.42, 0.049))
        .multiply(turnX((bend * Math.PI) / 180))
      const ankle = knee
        .clone()
        .multiply(translation(0.009 * s, -0.348, -0.032))
        .multiply(turnX(tilt))
      matrix[side + 'Hip'] = hip
      matrix[side + 'Knee'] = knee
      matrix[side + 'Ankle'] = ankle
    }
    const result = value(plan.read(poses))
    for (const [id, expected] of Object.entries(matrix)) oracle.read(result.joints[id], expected)
  }
  const summary = oracle.report()
  assert.equal(summary.count, 16800)
  t.diagnostic(JSON.stringify(summary))
})
test('A reverse-declared chain of 512 arbitrary axes agrees with matrix products at all joints', (t) => {
  let seed = 85487
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000 - 0.5
  const rows: Joint[] = []
  const matrices = Array.from({ length: 512 }, (_, i) => {
    const p = [random(), random(), random()] as const
    const axis = [random(), random(), random()] as const
    const fixed = random() * 2
    const id = 'J' + i
    rows.unshift(
      joint(
        id,
        i ? 'J' + (i - 1) : null,
        offset('m', ...p),
        turn(axis, drive('dial', 'rad')),
        turn('z', radians(fixed)),
      ),
    )
    return { id, p, axis: new Vector3(...axis).normalize(), fixed }
  })
  const plan = compileSkeleton(skeleton(stage, rows))
  const oracle = compare()
  for (let step = 0; step < 24; step++) {
    const angle = ((step - 12) * Math.PI) / 6
    const frame = value(plan.read({ dial: radians(angle) }))
    const expected = new Matrix4()
    for (const { id, p, axis, fixed } of matrices) {
      expected
        .multiply(translation(...p))
        .multiply(new Matrix4().makeRotationAxis(axis, angle))
        .multiply(turnZ(fixed))
      oracle.read(frame.joints[id], expected)
    }
  }
  const summary = oracle.report()
  assert.equal(summary.count, 12288)
  t.diagnostic(JSON.stringify(summary))
})
