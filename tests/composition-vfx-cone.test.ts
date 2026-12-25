import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { quantity, convert, range, type Measure } from '../packages/engine/src/units'
import { type Result } from '../packages/engine/src/composition'
import { compileVfx, emission, sparks, space, spray, vfx, type Vector } from '../packages/engine/src/vfx'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const deck = space('Deck', 'm')
const jet = (count: number, angle: number) =>
  compileVfx(
    vfx('Sampler', {
      ...sparks(),
      motion: spray(count, range('m/s', 2, 6), quantity('rad', angle), quantity('m/s2', -9.81)),
    }),
  )

test('Uniform spherical cap in arbitrary frames and closed-form ballistic seeks agree with independent Three.js vectors', (t) => {
  const normals: Vector[] = [
    [1, 0, 0],
    [0, -1, 0],
    [0, 0, 1],
    [3, 4, 5],
    [-8, 2, -1],
    [1e308, -1e308, 0],
    [2 * Number.MIN_VALUE, Number.MIN_VALUE, 0],
  ]
  const count = 1024
  const gravity = new Vector3(0, -9.81, 0),
    start = new Vector3(0, 0.03, -2)
  let maxPositionError = 0,
    maxSpeedError = 0,
    particles = 0,
    measurements = 0
  for (const angle of [0, 1e-7, 0.75, Math.PI / 2, Math.PI]) {
    const plan = jet(count, angle)
    const target = plan.createBuffer()
    const histogram = new Uint32Array(8)
    const moments = new Vector3()
    let sum = 0
    for (const [k, normal] of normals.entries()) {
      const axis = (
        k === 5 ? new Vector3(1, -1, 0) : k === 6 ? new Vector3(2, 1, 0) : new Vector3(...normal)
      ).normalize()
      const run = value(plan.spawn(emission(deck, start.toArray(), normal, 0xffffffff - k)))
      const initial = value(run.read(0)).layers[0].points
      const cone = Math.cos(angle)
      for (const { velocity } of initial) {
        const v = new Vector3(...velocity),
          speed = v.length()
        assert.ok(speed >= 2 - 1e-12 && speed <= 6 + 1e-12)
        v.normalize()
        const along = v.dot(axis)
        assert.ok(along >= cone - 1e-14)
        if (angle > 1e-6)
          histogram[Math.min(7, Math.max(0, Math.floor(((along - cone) * 8) / (1 - cone))))]++
        moments.addScaledVector(v.addScaledVector(axis, -along), 1 / count / normals.length)
        sum += speed
        particles++
      }
      // Integrate via separate position, velocity and acceleration vectors.
      for (const time of [0.349999, 0.000001, 0.1, 0.249111, 0.125, 0]) {
        const frame = value(run.readInto(target, time))
        for (let i = 0; i < count; i++) {
          const v = new Vector3(...initial[i].velocity)
          const p = start
            .clone()
            .addScaledVector(v, time)
            .addScaledVector(gravity, 0.5 * time * time)
          v.addScaledVector(gravity, time)
          maxPositionError = Math.max(
            maxPositionError,
            p.distanceTo(new Vector3().fromArray(frame.positions, 3 * i)),
          )
          maxSpeedError = Math.max(
            maxSpeedError,
            v.distanceTo(new Vector3().fromArray(frame.velocities, 3 * i)),
          )
          measurements++
        }
      }
    }
    if (angle > 1e-6)
      for (const actual of histogram)
        assert.ok(
          Math.abs(actual / ((normals.length * count) / 8) - 1) < 0.15,
          JSON.stringify(histogram),
        )
    assert.ok(moments.length() < 0.035)
    assert.ok(Math.abs(sum / (normals.length * count) - 4) < 0.06)
  }
  t.diagnostic(JSON.stringify({ particles, measurements, maxPositionError, maxSpeedError }))
  assert.ok(maxPositionError < 3e-15)
  assert.ok(maxSpeedError < 3e-15)
})

test('The cap is stable at small angles and an explicit speed conversion has the same launch as a fixed value', () => {
  const sample = (angle: number, source: Measure<'m/s'> = quantity('m/s', 1)) => {
    const layer = { ...sparks(), motion: spray(24, source, quantity('rad', angle), quantity('m/s2', 0)) }
    const run = value(compileVfx(vfx('Jet', layer)).spawn(emission(deck, [0, 0, 0], [0, 1, 0], 100)))
    return value(run.read(0.1)).layers[0].points
  }
  const tiny = sample(1e-12)
  assert.deepEqual(sample(1e-12, convert(quantity('km/h', 3.6), 'm/s')), tiny)
  for (const {
    velocity: [x, y, z],
  } of tiny) {
    assert.equal(y, 1)
    assert.ok(Math.hypot(x, z) > 0 && Math.hypot(x, z) <= 1e-12)
  }
})
