import assert from 'node:assert/strict'
import test from 'node:test'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import { grip, names, peg, rest, sampleTraveller, sides, type Mount } from './traveller'
import { alongside, drive, startJourney } from './vehicle'
import { atRest, controls, tick, trailSize } from './walk'

const flat = () => 8
const sole: Vec3 = [0, -0.09, -0.059]
type Pose = ReturnType<typeof sampleTraveller>

function distance(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}
function world(p: Pose, joint: string, offset: Vec3 = [0, 0, 0]) {
  return transform.applyPoint(p.globals[joint], offset)
}
function local(p: Pose, joint: string) {
  return transform.applyPoint(transform.inverse(p.frame), world(p, joint))
}
// Evaluate bike.wgsl's skAxes independently. Inverting p.frame would also
// undo an incorrect pitch or bank sign and hide a disconnected grip.
function chassis(b: Mount, [x, y, z]: Vec3): Vec3 {
  const across = (x - b.x) * Math.cos(b.yaw) + (z - b.z) * Math.sin(b.yaw)
  const back = (z - b.z) * Math.cos(b.yaw) - (x - b.x) * Math.sin(b.yaw)
  const height = (y - b.y) * Math.cos(b.pitch) + back * Math.sin(b.pitch)
  return [
    across * Math.cos(b.bank) - height * Math.sin(b.bank),
    across * Math.sin(b.bank) + height * Math.cos(b.bank),
    back * Math.cos(b.pitch) - (y - b.y) * Math.sin(b.pitch),
  ]
}
function checkLinks(p: Pose) {
  for (const side of sides) {
    const k = names(side)
    for (const [root, hinge, tip] of [
      [k.arm, k.fore, k.hand],
      [k.thigh, k.shin, k.foot],
    ]) {
      for (const [a, b] of [
        [root, hinge],
        [hinge, tip],
      ]) {
        const length = distance(world(p, a), world(p, b))
        assert.ok(Math.abs(length - distance(rest[a], rest[b])) < 1e-6, `${a} → ${b} is ${length} m`)
      }
    }
  }
}
function transfer(side: number) {
  const s = startJourney(flat)
  s.bike.side = side
  Object.assign(s, alongside(s.bike, flat), { yaw: s.bike.yaw })
  return (seat: number) =>
    sampleTraveller(s, { ...s.bike, seat }, flat, s.time + seat * drive.climbSeconds)
}

test('both resting boots follow the ground while the upper body breathes', () => {
  const ground = (x: number, z: number) => 8 + 0.08 * x - 0.15 * z
  const s = startJourney(ground)
  s.yaw = 0.63
  const poses = [0, 0.6, 1.2].map((t) => sampleTraveller(s, s.bike, ground, t))
  for (const p of poses) {
    checkLinks(p)
    for (const side of sides) {
      const foot = names(side).foot
      const [x, y, z] = world(p, foot, sole)
      assert.ok(Math.abs(ground(x, z) - y) < 1e-5)
      assert.ok(distance(world(poses[0], foot, sole), [x, y, z]) < 1e-5)
    }
  }
  assert.ok(distance(world(poses[0], 'chest'), world(poses[1], 'chest')) > 0.001)
})

test('each heel strike leads with the opposite hand in walking and running', () => {
  const s = startJourney(flat)
  s.yaw = -1.7
  for (const speed of [controls.walk, controls.run]) {
    s.speed = speed
    for (const side of sides) {
      s.phase = side === 1 ? 0 : Math.PI
      const p = sampleTraveller(s, s.bike, flat, s.time)
      checkLinks(p)
      const leading = names(side)
      const other = names(-side)
      // Forward is -Z in the traveller's own frame, regardless of world heading.
      assert.ok(local(p, leading.foot)[2] < local(p, other.foot)[2])
      assert.ok(local(p, other.hand)[2] < local(p, leading.hand)[2])
    }
  }
})

test('during support the solved boot stays on the footprint recorded by the controller', () => {
  for (const run of [false, true]) {
    const s = startJourney(flat)
    const input = { ...atRest, forward: 1, run }
    s.heading = s.yaw = 0.8
    // Check one complete left/right pair after the ring buffer wraps.
    for (let i = 0; i < 1500 && s.step < trailSize + 2; i++) {
      const step = s.step
      tick(s, input, 1 / 120, flat)
      if (s.step === step || step < trailSize) continue
      const offset = (step % trailSize) * 4
      const mark: Vec3 = [s.trail[offset], flat(), s.trail[offset + 1]]
      const foot = names(s.step % 2 === 0 ? 1 : -1).foot
      for (let j = 0; j < 4; j++) {
        const p = sampleTraveller(s, s.bike, flat, s.time)
        const drift = distance(world(p, foot, sole), mark)
        assert.ok(drift < 0.005, `${foot} drifted by ${drift} m at ${s.speed} m/s`)
        tick(s, input, run ? 0.04 : 0.08, flat)
      }
    }
    assert.equal(s.step, trailSize + 2)
  }
})

test('either side can transfer weight onto a peg and clear the saddle, including a reverse seek', () => {
  for (const side of sides) {
    const sample = transfer(side)
    const poses = Array.from({ length: 41 }, (_, i) => sample(i / 40))
    for (const p of poses) checkLinks(p)
    const over = poses[22]
    assert.ok(distance(local(over, names(side).foot), peg(side)) < 1e-5)
    assert.ok(local(over, names(-side).foot)[1] > 0.55)
    for (const i of [40, 37, 22, 8, 0]) assert.deepEqual(sample(i / 40).globals, poses[i].globals)
  }
})

test('knees stay on a continuous bend through the full transfer at 120 Hz', () => {
  const frames = Math.round(drive.climbSeconds * 120)
  const jumps: string[] = []
  for (const side of sides) {
    const sample = transfer(side)
    let previous = sample(0)
    for (let i = 1; i <= frames; i++) {
      const current = sample(i / frames)
      for (const limb of sides) {
        const knee = names(limb).shin
        const delta = distance(world(current, knee), world(previous, knee))
        if (delta >= 0.08) jumps.push(`side ${side}, frame ${i}, ${knee} moved ${delta} m`)
      }
      previous = current
    }
  }
  assert.deepEqual(jumps, [])
})

test('hands and feet follow the chassis through bank and pitch', () => {
  const s = startJourney(flat)
  for (const side of sides) {
    const b = {
      ...s.bike,
      seat: 1,
      yaw: 2.1,
      pitch: 0.35 * side,
      bank: drive.maxBank * side,
      speed: drive.boost,
    }
    for (const t of [0, 0.4, 1.1]) {
      const p = sampleTraveller(s, b, flat, t)
      checkLinks(p)
      for (const limb of sides) {
        const k = names(limb)
        const hand = distance(chassis(b, world(p, k.hand)), grip(limb))
        const boot = distance(chassis(b, world(p, k.foot)), peg(limb))
        assert.ok(hand < 1e-5, `${k.hand} is ${hand} m from the handle`)
        assert.ok(boot < 1e-5, `${k.foot} is ${boot} m from the peg`)
      }
    }
  }
})

test('the supporting glove reaches first, then stays through toe contact on the way down', () => {
  for (const side of sides) {
    const s = startJourney(flat)
    const b = s.bike
    b.side = side
    Object.assign(s, alongside(b, flat), { yaw: b.yaw })
    const sample = (seat: number, mode: 'mount' | 'dismount') =>
      sampleTraveller(s, { ...b, seat, mode }, flat, s.time)
    const hand = (p: Pose, side: number) => distance(local(p, names(side).hand), grip(side))
    const sole = (p: Pose, z: number) => world(p, names(-side).foot, [0, -0.09, z])[1] - flat()
    const mounting = sample(0.26, 'mount')
    assert.ok(hand(mounting, side) < 0.006 && hand(mounting, -side) > 0.2)
    const over = sample(0.54, 'mount')
    assert.ok(hand(over, -side) < 0.009)
    const toe = sample(0.2, 'dismount')
    assert.ok(Math.abs(sole(toe, -0.204)) < 0.003)
    assert.ok(sole(toe, 0.086) > 0.035)
    assert.ok(hand(toe, side) < 0.01)
    assert.ok(hand(sample(0.2, 'mount'), side) > 0.06)
    const release = sample(0.1, 'dismount')
    assert.ok(Math.abs(sole(release, 0.086)) < 0.003)
    assert.ok(hand(release, side) > 0.15)
  }
})
