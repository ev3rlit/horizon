import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three'
import { seconds } from '../packages/engine/src/composition/index.ts'
import { readElevation } from '../packages/engine/src/elevation.ts'
import { surface } from '../packages/engine/src/field/index.ts'
import { quantity } from '../packages/engine/src/units/index.ts'
import {
  joint,
  skeleton,
  offset,
  drive,
  slide,
  footIK,
  reach,
  twoBone,
  rig,
  constrain,
  channel,
  clip,
  keyframe,
  track,
  compileRig,
} from '../packages/engine/src/animation/index.ts'

const m = (value) => quantity('m', value)
const measure = (name, f) =>
  channel(
    name,
    track(
      'm',
      Array.from({ length: 21 }, (_, i) => keyframe(seconds(i / 20), m(f(i / 20)))),
    ),
  )
const side = [
  ['Left', -1],
  ['Right', 1],
]
// Reuse Meridian's stride and lift amplitudes. The independent observer works
// from the original elevation data and Three.js vectors, never the field plan.
function stride(direction, phase) {
  return direction * 0.34 * Math.cos(2 * Math.PI * phase)
}
function lift(direction, phase) {
  return 0.09 + 0.162 * Math.max(0, direction * Math.sin(2 * Math.PI * phase))
}
function between(fn, d, t) {
  const i = Math.min(19, Math.floor(t * 20)),
    w = t * 20 - i
  return (1 - w) * fn(d, i / 20) + w * fn(d, (i + 1) / 20)
}
export function verifyFooting(report, patch, lattice, original) {
  const { x, z, space } = lattice
  const east = (x.max + x.min) / 2,
    south = (z.max + z.min) / 2
  const y = readElevation(original, east, south) + 1.22
  const radius = 0.1
  const ramp = surface(patch, m(radius))
  const body = skeleton(
    space,
    side.flatMap(([s, d]) => [
      joint(s + 'Hip', null, offset('m', east + d * 0.14, y, south)),
      joint(s + 'Knee', s + 'Hip', offset('m', 0, -0.8, 0)),
      joint(s + 'Ankle', s + 'Knee', offset('m', 0, -0.8, 0)),
      joint(s + 'Sole', s + 'Ankle', offset('m', 0, -0.09, 0)),
      joint(s + 'Toe', s + 'Sole', offset('m', 0, 0, 0.12)),
      joint(
        s + 'Guide',
        null,
        offset('m', east + d * 0.14, y, south),
        slide('z', drive(s + 'Stride', 'm')),
      ),
    ]),
  )
  const walk = clip(
    side.flatMap(([s, d]) => [
      measure(s + 'Stride', (t) => stride(d, t)),
      measure(s + 'Lift', (t) => lift(d, t)),
    ]),
  )
  const source = constrain(
    rig(body, walk),
    side.map(([s]) =>
      footIK(
        reach(twoBone(s + 'Hip', s + 'Knee', s + 'Ankle', 'z'), s + 'Guide', 'clamp'),
        ramp,
        drive(s + 'Lift', 'm'),
      ),
    ),
  )
  const plan = compileRig(JSON.parse(JSON.stringify(source)))
  const query = (u, v) => new Vector3(u, readElevation(original, u, v), v)
  const stats = (report.feet ??= {
    reached: 0,
    clamped: 0,
    support: 0,
    swing: 0,
    maxPositionError: 0,
    maxDirectionError: 0,
    maxLengthError: 0,
  })
  for (let n = 0; n < 251; n++) {
    const t = ((n * 73) % 251) / 250
    const result = plan.trace(t)
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    const { pose, constraints, contacts } = result.value
    assert.equal(contacts.length, 2)
    for (const { index, status, residual } of constraints) {
      const [s, d] = side[index]
      const u = east + d * 0.14,
        v = south + between(stride, d, t)
      const clearance = between(lift, d, t)
      const normal = query(u, v + radius)
        .sub(query(u, v - radius))
        .cross(query(u + radius, v).sub(query(u - radius, v)))
        .normalize()
      const location = query(u, v)
      const target = location.clone().addScaledVector(normal, clearance)
      const pivot = new Vector3(u, y, south)
      const leftover = Math.max(0, target.distanceTo(pivot) - 1.6)
      assert.equal(status, leftover > 0 ? 'clamped' : 'reached')
      assert.ok(Math.abs(residual - leftover) < 1e-8)
      stats[status]++
      const joint = (name) => new Vector3(...pose.joints[s + name].position)
      const foot = joint('Ankle')
      const sole = joint('Sole')
      const knee = joint('Knee')
      const expected = leftover ? pivot.clone().add(target.sub(pivot).setLength(1.6)) : target
      const actualUp = new Vector3(0, 1, 0).applyQuaternion(
        new Quaternion(...pose.joints[s + 'Ankle'].rotation),
      )
      stats.maxDirectionError = Math.max(stats.maxDirectionError, normal.distanceTo(actualUp))
      stats.maxLengthError = Math.max(
        stats.maxLengthError,
        Math.abs(knee.distanceTo(foot) - 0.8),
        Math.abs(knee.distanceTo(pivot) - 0.8),
      )
      stats.maxPositionError = Math.max(
        stats.maxPositionError,
        foot.distanceTo(expected),
        sole.distanceTo(expected.clone().addScaledVector(normal, -0.09)),
      )
      if (!leftover) {
        const offset = clearance - 0.09
        if (Math.abs(offset) < 1e-12) stats.support++
        else stats.swing++
        assert.ok(sole.distanceTo(location.clone().addScaledVector(normal, offset)) < 1e-8)
        assert.ok(Math.abs(joint('Toe').sub(location).dot(normal) - offset) < 1e-8)
      }
      assert.ok(
        stats.maxPositionError < 1e-8 && stats.maxDirectionError < 1e-8 && stats.maxLengthError < 1e-8,
        JSON.stringify(stats),
      )
    }
  }
  return source
}
