import test from 'node:test'
import assert from 'node:assert/strict'
import { atRest, controls } from './walk'
import { stoneAt, type Ground } from './terrain'
import {
  alongside,
  chase,
  drive,
  interact,
  travel,
  startJourney,
  separation,
  type Journey,
  type DriveInput,
} from './vehicle'

const flat = () => 8
const thrust = { ...atRest, forward: 1 }
const boost = { ...thrust, run: true }
function advance(
  s: Journey,
  duration: number,
  input: DriveInput = atRest,
  ground: Ground = flat,
  rate = 60,
) {
  for (let i = 0; i < Math.round(duration * rate); i++) travel(s, input, 1 / rate, ground)
}
function mount(ground: Ground = flat, rate = 60) {
  const s = startJourney(ground)
  interact(s, ground)
  advance(s, 4, atRest, ground, rate)
  assert.equal(s.bike.mode, 'ride')
  assert.equal(s.bike.seat, 1)
  return s
}
test('walk to the saddle, plant feet, blend to chase, coast down and reboard the same bike', () => {
  const s = startJourney(flat)
  assert.ok(separation(s) < drive.reach)
  const phases = new Set([s.bike.mode])
  const seated = s.bike
  let last = chase(s, flat)
  interact(s, flat)
  for (let i = 0; i < 260; i++) {
    travel(s, atRest, 1 / 60, flat)
    phases.add(seated.mode)
    if (seated.mode === 'mount') {
      const end = alongside(seated, flat)
      assert.equal(s.x, end.x)
      assert.equal(s.z, end.z)
      assert.equal(s.yaw, seated.yaw)
      assert.equal(s.speed, 0)
    }
    const camera = chase(s, flat)
    assert.ok(Math.hypot(...camera.position.map((n, j) => n - last.position[j])) < 0.6)
    last = camera
  }
  assert.deepEqual([...phases], ['foot', 'approach', 'mount', 'ride'])
  assert.ok(s.step >= 2)
  advance(s, 4, boost)
  assert.equal(seated.speed, drive.boost)
  assert.ok(seated.boost)
  const before = seated.z
  interact(s, flat)
  advance(s, 0.7, thrust)
  assert.equal(seated.mode, 'brake')
  assert.ok(seated.z < before && seated.speed < drive.boost)
  advance(s, 2.6)
  assert.equal(seated.mode, 'dismount')
  assert.equal(seated.speed, 0)
  advance(s, 1.4)
  assert.equal(seated.mode, 'foot')
  const spot = [seated.x, seated.z]
  assert.ok(Math.abs(separation(s) - 0.914) < 0.01)
  interact(s, flat)
  advance(s, 2)
  assert.equal(seated.mode, 'ride')
  assert.deepEqual([seated.x, seated.z], spot)
})
test('parked hull blocks walking, distance limits interaction, and approach is cancellable', () => {
  const s = startJourney(flat)
  const b = s.bike
  s.x = b.x - 2 * Math.cos(b.yaw)
  s.z = b.z - 2 * Math.sin(b.yaw)
  s.heading = s.yaw = b.yaw + Math.PI / 2
  advance(s, 2, thrust)
  assert.ok(separation(s) >= 0.71)
  interact(s, flat)
  assert.equal(b.mode, 'approach')
  interact(s, flat)
  assert.equal(b.mode, 'foot')
  advance(s, 5, { ...thrust, forward: -1 })
  assert.ok(separation(s) > drive.reach)
  s.heading = b.yaw
  const heading = s.heading
  interact(s, flat)
  assert.equal(b.mode, 'foot')
  assert.ok(b.until > s.time)
  assert.equal(s.heading, heading)
  advance(s, 0.1)
  assert.ok(Math.abs(s.heading - heading) < 0.41)
  advance(s, 1.4)
  assert.ok(Math.abs(s.heading - Math.atan2(b.x - s.x, s.z - b.z)) < 0.005)
  assert.ok(!b.locating)
})
test('both sides, nose and tail approach avoid clipping the chassis', () => {
  for (const [x, z] of [
    [2.5, 0],
    [-2.5, 0],
    [0, -3.8],
    [0, 3.8],
  ]) {
    const s = startJourney(flat)
    const b = s.bike
    b.yaw = 0
    s.x = b.x + x
    s.z = b.z + z
    interact(s, flat)
    for (let i = 0; i < 360; i++) {
      travel(s, atRest, 1 / 60, flat)
      if (b.mode === 'approach')
        assert.ok(Math.abs(b.x - s.x) >= 0.71 || Math.abs(b.z - 0.12 - s.z) >= 1.71)
    }
    assert.equal(b.mode, 'ride', 'Approach from ' + [x, z])
    advance(s, 4)
    interact(s, flat)
    advance(s, 2)
    assert.equal(b.mode, 'foot')
    assert.equal(Math.sign(s.x - b.x), b.side)
    const before = [s.x, s.z]
    advance(s, 1, thrust)
    assert.ok(Math.hypot(s.x - before[0], s.z - before[1]) > 1.7)
  }
})
test('boost, bank, brake and reverse integrate independently of display refresh rate', () => {
  const results = [30, 60, 120].map((rate) => {
    const s = mount(flat, rate)
    advance(s, 3, boost, flat, rate)
    advance(s, 0.5, { ...boost, right: 1 }, flat, rate)
    assert.ok(s.bike.bank > 0.3 && s.bike.yaw > 0.5)
    advance(s, 3, { ...boost, brake: true }, flat, rate)
    assert.equal(s.bike.speed, 0)
    advance(s, 1.5, { ...thrust, forward: -1 }, flat, rate)
    assert.equal(s.bike.speed, -drive.reverse)
    return s.bike
  })
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[0], results[2])
})
test('terrain clearance, water and a clear way through the centre of the arch', () => {
  const ground: Ground = (x, z) => (z < -125 ? -1 : 4 + 3 * Math.cos(z / 9) + Math.sin(x * 0.08))
  const s = mount(ground)
  const b = s.bike
  b.yaw = Math.atan2(62 - b.x, b.z + 190)
  for (let i = 0; i < 480; i++) {
    travel(s, boost, 1 / 60, ground)
    assert.ok(b.y >= Math.max(ground(b.x, b.z), 0) + 0.3)
    const lens = chase(s, ground)
    assert.ok(lens.position[1] > Math.max(0, ground(lens.position[0], lens.position[2])))
  }
  assert.ok(b.z < -205)
  assert.ok(b.wet)
  interact(s, ground)
  advance(s, 5, atRest, ground)
  assert.equal(b.mode, 'foot')
  assert.ok(s.wet)
  assert.equal(s.y, -controls.wadeDepth)
})
test('a raised stone under one skid cannot trap the rider in braking or sink the parked bike', () => {
  const s = mount()
  const b = s.bike
  b.yaw = 0
  const stone: Ground = (x, z) => (Math.hypot(x - b.x - 0.45, z - b.z - 0.8) < 0.18 ? 8.55 : 8)
  advance(s, 1, atRest, stone)
  interact(s, stone)
  advance(s, 3, atRest, stone)
  assert.equal(b.mode, 'foot')
  assert.ok(b.y >= 8.55 + 0.25 - 0.022)
})
test('cancelling a stop keeps the same saddle, direction and remaining momentum', () => {
  const s = mount()
  advance(s, 4, boost)
  interact(s, flat)
  advance(s, 0.5)
  const { speed, yaw } = s.bike
  assert.ok(speed > 0 && speed < drive.boost)
  interact(s, flat)
  assert.equal(s.bike.mode, 'ride')
  assert.equal(s.bike.seat, 1)
  assert.equal(s.bike.speed, speed)
  assert.equal(s.bike.yaw, yaw)
  advance(s, 1, boost)
  assert.equal(s.bike.speed, drive.boost)
})
test('a stone rib stops the bike, the outer boundary allows turning back, and unsafe boarding fails', () => {
  const s = mount()
  const b = s.bike
  b.x = 12
  b.z = -180
  b.yaw = 0
  advance(s, 4, boost)
  assert.ok(b.z > -206)
  assert.ok(!stoneAt(b.x, b.y, b.z, 0.52))
  assert.equal(b.speed, 0)
  b.z = 0
  b.x = controls.maxRadius - 25
  b.yaw = Math.PI / 2
  advance(s, 5, boost)
  assert.ok(b.x < controls.maxRadius)
  b.yaw = -Math.PI / 2
  advance(s, 2, thrust)
  assert.ok(b.x < controls.maxRadius - 18)
  const cliff = () => -4
  const steep: Ground = (x, z) => (Math.hypot(x - b.x, z - b.z) > 0.65 ? cliff() : 8)
  b.speed = 0
  interact(s, steep)
  advance(s, 0.4, atRest, steep)
  assert.equal(b.mode, 'ride')
  assert.ok(b.until > s.time)
})
