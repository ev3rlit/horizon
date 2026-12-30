import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { gait, locomotion } from '@everlight/locomotion'
import { bake } from './bake.ts'
import { giraffe } from './giraffe.js'
import { height, mix, groundCover } from './savanna.js'
import { strideSpan } from './athletics.js'
import { game, spin } from './motion.js'
import { pasture } from './feeding.js'

const still = { horizontal: 0, vertical: 0, sprint: false, yaw: 0, pitch: 0.058, zoom: 1, aspect: 1.6 }
const sprint = { ...still, vertical: -1, sprint: true }
let animal
const sole = []
before(async () => {
  animal = await giraffe(await bake())
  for (let i = 0; i < animal.rest.length; i += 3) {
    const [x, y, z] = animal.rest.subarray(i, i + 3)
    const foot = Number(x > 0) + 2 * Number(z > 0)
    if (y < 0.005 && (!sole[foot] || y < sole[foot].y)) sole[foot] = { y, v: 4 * i }
  }
  assert.equal(sole.length, 4)
})
function worldFeet(state) {
  animal.animate(state)
  return sole.map(({ v }) => {
    const [x, y, z] = animal.vertices.subarray(v, v + 3)
    const c = Math.cos(state.angle),
      s = Math.sin(state.angle)
    const a = state.position[0] + c * x + s * z,
      b = state.position[2] + c * z - s * x
    return { x: a, z: b, clearance: state.position[1] + y - height(a, b) }
  })
}
for (const age of [0, 0.5, 1]) {
  test('Rotary gallop transfers weight in order and holds planted hooves at age ' + age, () => {
    const { legs } = animal.athletics
    const size = mix(1, animal.scale, age),
      stride = strideSpan(age) * size
    const at = (phase) => {
      const z = -stride * phase
      return worldFeet({
        time: phase,
        phase: phase % 1,
        age,
        position: [0, height(0, z), z],
        walking: 1,
        running: 1,
        angle: 0,
      })
    }
    const touches = []
    for (const [index, leg] of legs.entries()) {
      const onset = (1 - leg.offset) % 1
      const a = at(onset + 0.03)[index],
        b = at(onset + 0.24)[index]
      assert.ok(Math.abs(a.clearance) < 0.002 && Math.abs(b.clearance) < 0.002)
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.001)
      assert.ok(at(onset + 0.63)[index].clearance > 0.18 * size)
      touches.push([onset, leg.key])
    }
    assert.deepEqual(
      touches.sort(([a], [b]) => a - b).map(([, key]) => key),
      ['HL', 'HR', 'FR', 'FL'],
    )
    const flight = at(0.953 + 0.014 * age)
    assert.ok(flight.every((p) => p.clearance > 0.025 * size))
    const first = at(0.00001),
      last = at(0.99999)
    first.forEach((p, i) => assert.ok(Math.abs(p.z - last[i].z - stride) < 0.001))
    const pattern = gait.define(1, legs)
    assert.deepEqual(gait.stance(pattern, 0.37), ['FR', 'HR'])
  })
}
test('Space alternates airborne poses, ignores a double press, pauses and lands on the same ground', () => {
  const play = game(animal)
  const poses = new Set(),
    shapes = new Set()
  for (let i = 0; i < 5; i++) {
    const rest = play.update(0, still)
    play.jump()
    assert.ok(play.update(0.065, still).jump.crouch > 0.95)
    const flight = play.update(0.425, still)
    const before = worldFeet(flight)
    assert.ok(before.every((p) => p.clearance > 0.62))
    play.jump()
    play.evolve()
    play.eat()
    assert.deepEqual(play.update(0, still), flight)
    const name = flight.jump.pose.name
    if (i < 4) assert.ok(!poses.has(name))
    poses.add(name)
    shapes.add(before.map((p) => p.z.toFixed(2)).join('/'))
    let state = flight,
      landed = false
    for (let frame = 0; frame < 65; frame++) {
      state = play.update(1 / 60, still)
      if (state.jump?.landed && state.jump.crouch > 0.5) landed = true
    }
    assert.ok(landed)
    assert.equal(state.jump, undefined)
    assert.deepEqual(state.position, rest.position)
    assert.ok(worldFeet(state).every((p) => Math.abs(p.clearance) < 0.002))
  }
  assert.equal(poses.size, 4)
  assert.equal(shapes.size, 5)
})
test('A running jump carries momentum over uneven ground and follows the engine parabola', () => {
  const play = game(animal)
  play.evolve()
  play.update(spin.seconds, still)
  for (let i = 0; i < 90; i++) play.update(1 / 60, sprint)
  play.jump()
  let start, mid, last, grounded
  for (let i = 0; i < 120; i++) {
    const state = play.update(1 / 60, i < 16 ? sprint : still)
    if (i === 16) start = state
    if (i === 28) mid = state
    if (i === 40) last = state
    if (!state.jump) grounded = state
  }
  assert.ok(last.position[2] < start.position[2] - 1)
  const delta = locomotion.jump([0, 0, 0], [0, 0, 0], 0.2)[1]
  assert.ok(Math.abs((start.position[1] + last.position[1]) / 2 - mid.position[1] - delta) < 1e-6)
  assert.ok(worldFeet(mid).every((p) => p.clearance > 0))
  assert.ok(grounded)
  assert.ok(Math.abs(grounded.position[1] - height(grounded.position[0], grounded.position[2])) < 0.001)
})
test('A jump can interrupt eating before a bite, then E can feed again after landing', () => {
  const food = pasture()
  food.add(groundCover(-10, 0), false, () => {})
  const play = game(animal, spin, food)
  play.eat()
  assert.ok(play.update(0.85, still).feeding)
  play.jump()
  for (let i = 0; i < 96; i++) {
    const state = play.update(1 / 60, still)
    animal.animate(state)
    play.bite(animal.mouth)
  }
  assert.equal(play.update(0, still).age, 0)
  play.eat()
  assert.ok(play.update(0.2, still).feeding)
})
