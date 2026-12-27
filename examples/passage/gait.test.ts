import assert from 'node:assert/strict'
import test from 'node:test'
import { quat, transform, type Vec3 } from 'everlight-engine/spatial'
import { jointKeys, names, rest, sampleTraveller, sides } from './traveller'
import { startJourney } from './vehicle'
import { atRest, tick, controls } from './walk'

const forward = { ...atRest, forward: 1 }
const sprint = { ...forward, run: true }
const flat = () => 8
const dt = 1 / 120
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

test('takeoff, reversal and a sudden stop do not snap limbs or twist the skin off the skeleton', () => {
  const s = startJourney(flat)
  s.heading = 0
  const sample = () => sampleTraveller(s, s.bike, flat, s.time).globals
  let previous = sample()
  for (let i = 0; i < 352; i++) {
    const input = i < 119 ? sprint : i < 209 ? { ...sprint, forward: -1 } : atRest
    tick(s, input, dt, flat)
    const current = sample()
    for (const key of jointKeys) {
      const a = previous[key],
        b = current[key]
      const travel = distance(transform.applyPoint(a, [0, 0, 0]), transform.applyPoint(b, [0, 0, 0]))
      const angle = quat.angle(quat.fromMatrix(a), quat.fromMatrix(b))
      assert.ok(travel < (i < 4 ? 0.03 : 0.13), `${key} moved ${travel} m at frame ${i}`)
      assert.ok(angle < 0.35, `${key} turned ${angle} radians at frame ${i}`)
    }
    for (const side of sides) {
      const k = names(side)
      for (const [base, tip] of [
        [k.thigh, k.shin],
        [k.shin, k.foot],
        [k.arm, k.fore],
        [k.fore, k.hand],
      ]) {
        const end = transform.applyPoint(current[base], [0, -distance(rest[base], rest[tip]), 0])
        assert.ok(distance(end, transform.applyPoint(current[tip], [0, 0, 0])) < 1e-6)
      }
    }
    previous = current
  }
  assert.equal(s.gaitSpeed, 0)
})

test('weight shifts over the supporting foot without dropping the pelvis on each downhill stride', () => {
  for (const grade of [0, 0.22]) {
    const ground = (x: number, z: number) => 8 + grade * (z + 0.35 * x)
    const s = startJourney(ground)
    s.heading = 0
    const heights: number[] = []
    const weightShifts: number[] = []
    for (let i = 0; i < 360; i++) {
      tick(s, forward, dt, ground)
      if (i < 120) continue
      const p = sampleTraveller(s, s.bike, ground, s.time)
      const [x, y] = transform.applyPoint(p.globals.pelvis, [0, 0, 0])
      heights.push(y - s.y)
      weightShifts.push(x * Math.sin(s.phase))
    }
    const bob = Math.max(...heights) - Math.min(...heights)
    assert.ok(bob > 0.025 && bob < (grade ? 0.095 : 0.069), `pelvis height varies by ${bob} m`)
    assert.ok(weightShifts.reduce((sum, x) => sum + x, 0) / weightShifts.length > 0.013)
  }
})

test('both soles follow a cross-slope at heel, toe and outer edges', () => {
  const ground = (x: number, z: number) => 8 + 0.16 * x - 0.19 * z
  const s = startJourney(ground)
  s.yaw = 0.39
  const p = sampleTraveller(s, s.bike, ground, s.time)
  for (const side of sides) {
    const foot = p.globals[names(side).foot]
    for (const dx of [-0.052, 0.052])
      for (const dz of [-0.106, 0.106]) {
        const [x, y, z] = transform.applyPoint(foot, [dx, -0.09, dz - 0.059])
        assert.ok(Math.abs(ground(x, z) - y) < 1e-5)
      }
  }
})

test('walk has double support, run compresses on the stance leg and rises in flight', () => {
  const s = startJourney(flat)
  s.yaw = 0
  const sample = (speed: number, cycle: number) => {
    s.phase = cycle * Math.PI * 2
    s.speed = speed
    return sampleTraveller(s, s.bike, flat, s.time).globals
  }
  const sole = (m: ReturnType<typeof sample>['rightFoot']) =>
    Math.min(...[-0.204, 0.086].map((z) => transform.applyPoint(m, [0, -0.09, z])[1] - flat()))
  const walking = sample(controls.walk, 0.018)
  assert.ok(Math.abs(sole(walking.rightFoot)) < 0.003)
  assert.ok(Math.abs(sole(walking.leftFoot)) < 0.003)
  const contact = sample(controls.run, 0),
    load = sample(controls.run, 0.125),
    flight = sample(controls.run, 0.375)
  assert.ok(sole(load.rightFoot) < 0.001)
  assert.ok(sole(flight.leftFoot) > 0.02 && sole(flight.rightFoot) > 0.02)
  assert.ok(load.pelvis[13] < contact.pelvis[13] - 0.01)
  assert.ok(flight.pelvis[13] > load.pelvis[13] + 0.055)
  assert.ok(sample(controls.run, 0.59).rightFoot[13] > flat() + 0.42)
  for (const speed of [controls.walk, controls.run]) {
    const x = Array.from({ length: 80 }, (_, i) => sample(speed, i / 80).head[12])
    assert.ok(Math.max(...x) - Math.min(...x) < 0.07)
  }
})

test('braking and restarting mid-step preserve contacts and avoid snapping the recovering leg', () => {
  for (const length of [126, 129, 131, 144, 152, 168, 177, 183, 195])
    for (const wait of [5, 12, 20, 30, 68]) {
      const s = startJourney(flat)
      s.heading = 0
      for (let i = 0; i < length; i++) tick(s, sprint, dt, flat)
      const pose = () => sampleTraveller(s, s.bike, flat, s.time).globals
      let last = pose()
      const slide = { leftFoot: 0, rightFoot: 0 }
      for (let i = 0; i < wait + 22; i++) {
        tick(s, i < wait ? atRest : sprint, dt, flat)
        const now = pose()
        for (const foot of ['leftFoot', 'rightFoot'] as const) {
          const sole = (m: (typeof last)[string], z = -0.059) => transform.applyPoint(m, [0, -0.09, z])
          const down = (m: (typeof last)[string]) =>
            [-0.19, 0.075].every((z) => Math.abs(sole(m, z)[1] - flat()) < 0.001)
          const a = last[foot],
            b = now[foot]
          const travel = distance(sole(a), sole(b))
          // A restart must inherit the braking pose before returning to a full swing.
          const limit = i === wait ? 0.03 : 0.117
          assert.ok(travel < limit, `${foot} moved ${travel} m on ${length}/${wait}/${i}`)
          slide[foot] = i < wait && down(a) && down(b) ? slide[foot] + travel : 0
          assert.ok(slide[foot] < 0.023, `${foot} slid ${slide[foot]} m`)
        }
        assert.ok(Math.abs(last.pelvis[13] - now.pelvis[13]) < 0.036)
        last = now
      }
    }
})
