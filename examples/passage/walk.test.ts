import assert from 'node:assert/strict'
import test from 'node:test'
import { createRide } from './bike'
import { duration, sample } from './sequence'
import { fromRelief, stoneAt } from './terrain'
import { arrive, atRest, controls, follow, orbit, tick, trailSize } from './walk'

const flat = () => 8
const forward = { ...atRest, forward: 1 }
const sprint = { ...forward, run: true }

test('the last shot settles at the playable shoulder camera, without a cut or clock reset', () => {
  const s = arrive()
  const frame = sample(duration)
  const live = follow(s, flat)
  assert.equal(frame.time, s.time)
  for (const key of ['position', 'target'] as const) {
    for (const [i, n] of frame[key].entries()) {
      assert.ok(Math.abs(n - live[key][i]) < 1e-10)
      assert.ok(Math.abs(n - sample(duration - 0.016)[key][i]) < 0.001)
    }
  }
  assert.equal(live.fov, frame.fov)
  tick(s, atRest, 0.016, flat)
  assert.ok(s.time > duration)
  assert.deepEqual(follow(s, flat), live)
  assert.equal(s.step, 0)
})

test('the flight banks around fixed mounts, with exactly one lens cut and independent seeks', () => {
  const rig = createRide((x, z) => Math.sin(x * 0.04) + Math.cos(z * 0.015) + 2)
  for (const t of [40, 41, 43, 44.99, 45, 46.5, 50, 53, 54.99]) {
    const { x, y, z, bank, yaw } = rig.bikePose(t)
    const { position: p, up } = rig.ride(t)
    const mount = t < 45 ? [-1.47, 0.73, -1.4] : [-1.5, 1.02, 3.5]
    const lateral = (p[0] - x) * Math.cos(yaw) + (p[2] - z) * Math.sin(yaw)
    const back = (p[2] - z) * Math.cos(yaw) - (p[0] - x) * Math.sin(yaw)
    assert.ok(Math.abs(back - mount[2]) < 1e-8)
    assert.ok(Math.abs(lateral * Math.cos(bank) - (p[1] - y) * Math.sin(bank) - mount[0]) < 1e-8)
    assert.ok(Math.abs(Math.hypot(...up) - 1) < 1e-8)
    assert.ok(y > Math.sin(x * 0.04) + Math.cos(z * 0.015) + 2)
    const first = sample(t, rig.ride)
    sample(110, rig.ride)
    assert.deepEqual(sample(t, rig.ride), first)
  }
  assert.ok(rig.bikePose(40).z - rig.bikePose(55).z > 450)
})

test('survey interpolation uses the first channel, half-texel centres and clamped edges', () => {
  const ground = fromRelief({
    width: 2,
    height: 2,
    channels: 4,
    data: new Float32Array([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0]),
  })
  assert.equal(ground(0, 0), 2.5)
  assert.equal(ground(-1e5, -1e5), 1)
  assert.equal(ground(1e5, -1e5), 2)
  assert.equal(ground(-1e5, 1e5), 3)
  assert.equal(ground(1e5, 1e5), 4)
  assert.throws(() => fromRelief({ width: 2, height: 2, channels: 1, data: new Float32Array(3) }))
})

test('distance, footfalls and facing follow the input in camera space, independent of refresh rate', () => {
  const results = [30, 60, 120].map((rate) => {
    const s = arrive()
    s.heading = s.yaw = Math.PI / 2
    for (let i = 0; i < rate * 6; i++) tick(s, i < rate * 3 ? forward : sprint, 1 / rate, flat)
    assert.ok(s.x > 20 && s.x < 21)
    assert.ok(Math.abs(s.z) < 1e-9)
    assert.ok(s.step > trailSize)
    assert.equal(s.trail.length, trailSize * 4)
    assert.ok(s.trail[3] > 120)
    assert.equal(s.step, Math.floor(s.phase / Math.PI))
    return s
  })
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[0], results[2])
  const s = arrive()
  tick(s, sprint, 20, flat)
  assert.ok(Math.hypot(s.x, s.z) < 0.51)
  for (let i = 0; i < 30; i++) tick(s, atRest, 0.05, flat)
  assert.equal(s.speed, 0)
  const before = s.step
  tick(s, atRest, 0.05, flat)
  assert.equal(s.step, before)
})

test('a walker follows contours and wades slowly, and cannot pass through the gate stones', () => {
  const s = arrive()
  s.heading = 0
  const ground = (_: number, z: number) => 8 + z
  for (let i = 0; i < 50; i++) {
    tick(s, sprint, 0.05, ground)
    assert.equal(s.y, Math.max(-0.15, ground(s.x, s.z)))
  }
  assert.equal(s.wet, true)
  assert.ok(s.speed < 4)
  assert.equal(stoneAt(62, 1, -190, 0.3), false)
  assert.equal(stoneAt(16, 1, -201, 0.3), true)
  for (const x of [16, 62]) {
    const actor = { ...arrive(), x, y: 1, z: -180, heading: 0 }
    for (let i = 0; i < 100; i++) tick(actor, sprint, 0.1, () => 1)
    assert.equal(stoneAt(actor.x, actor.y, actor.z, 0.3), false)
    assert.equal(actor.z < -210, x === 62)
  }
})

test('the camera clears a rise and the exploration boundary still allows returning', () => {
  const s = arrive()
  s.heading = 0
  const hill = (_: number, z: number) => (z > 2 ? 11 : 8)
  const camera = follow(s, hill)
  assert.ok(camera.position[1] > 11)
  orbit(s, Math.PI / 2, 30, 25)
  assert.ok(s.tilt < Math.PI / 2)
  assert.equal(s.distance, 11)
  s.x = controls.maxRadius
  s.yaw = s.heading
  tick(s, sprint, 0.1, flat)
  assert.ok(Math.hypot(s.x, s.z) <= controls.maxRadius)
  for (let i = 0; i < 20; i++) tick(s, { ...sprint, forward: -1 }, 0.1, flat)
  assert.ok(s.x < controls.maxRadius - 2)
})
