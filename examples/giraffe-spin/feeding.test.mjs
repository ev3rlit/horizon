import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { bake } from './bake.ts'
import { giraffe } from './giraffe.js'
import { game, spin } from './motion.js'
import { growth } from '../procedural-modeling/castella/growth.ts'
import { biteTime, feedingRig, pasture } from './feeding.js'
import { grassland, groundCover, patch, tile } from './savanna.js'

let animal
const plots = []
const still = { horizontal: 0, vertical: 0, sprint: false, yaw: 0, pitch: 0.058, zoom: 1, aspect: 1.6 }
before(async () => {
  animal = await giraffe(await bake())
  for (const x of [-patch, 0])
    for (const z of [-patch, 0]) {
      const { shoots, crownFloats } = grassland(x, z)
      plots.push([groundCover(x, z), false], [shoots.subarray(0, crownFloats), true])
    }
})
function simulation() {
  const food = pasture(),
    writes = new Map()
  for (const [index, [data, leaves]] of plots.entries()) {
    food.add(data, leaves, (i, size) => writes.set([index, i].join('/'), { leaves, size }))
  }
  const play = game(animal, spin, food)
  function tick(dt, input = still) {
    const state = play.update(dt, input)
    animal.animate(state)
    return state
  }
  return { food, play, tick, writes }
}
test('Contact is counted once without a renderer, including a full skipped swallow', () => {
  for (const hz of [10, 30, 60, 0]) {
    const { play, food, writes } = simulation()
    const attempt = food.bite
    let calls = 0
    food.bite = (...args) => {
      calls++
      return attempt(...args)
    }
    play.eat()
    play.eat()
    play.update(0, still)
    assert.equal(calls, 0)
    const steps = hz ? 4.2 * hz : 1
    let state
    for (let i = 0; i < steps; i++) state = play.update(4.2 / steps, still)
    assert.equal(calls, 1)
    assert.equal(state.age, 1 / 8)
    assert.equal(state.feeding, undefined)
    assert.ok(writes.size > 0)
  }
})

test('A jump on either side of contact preserves only a completed bite without drawing a frame', () => {
  for (const before of [true, false]) {
    const { play, writes } = simulation()
    play.eat()
    play.update(biteTime + (before ? -0.001 : 0.001), still)
    play.jump()
    play.evolve()
    play.eat()
    assert.ok(play.update(0.3, still).jump)
    const end = play.update(4, still)
    assert.equal(end.age, before ? 0 : 1 / 8)
    assert.equal(writes.size > 0, !before)
  }
})

function verifyContact(state) {
  assert.equal(state.feeding.weight, 1)
  const [x, y, z] = state.feeding.target
  const [a, b, c] = animal.mouth
  assert.ok(Math.hypot(x - a, y - b, z - c) < 0.001, JSON.stringify([state.feeding.target, [a, b, c]]))
  assert.ok(animal.vertices.every(Number.isFinite))
}
for (const age of [0, 1]) {
  test('The actual mouth meets moving grass before clipping and regrowth, age ' + age, () => {
    const { play, tick, writes } = simulation()
    if (age) {
      play.evolve()
      tick(spin.seconds)
    }
    play.eat()
    const first = tick(0.72)
    assert.equal(first.feeding.leaves, false)
    play.eat()
    assert.deepEqual(tick(0).feeding, first.feeding)
    assert.equal(writes.size, 0)
    const contact = tick(biteTime - 0.72)
    verifyContact(contact)
    const lift = tick(0.28)
    assert.ok(lift.feeding.sprig > 0 && lift.feeding.chew > 0)
    assert.ok(writes.size > 0)
    for (const w of writes.values()) assert.ok(!w.leaves && w.size < 0.3)
    assert.equal(tick(2).feeding, undefined)
    tick(6)
    for (const w of writes.values()) assert.ok(w.size > 0.3 && w.size < 1)
    tick(3)
    for (const w of writes.values()) assert.equal(w.size, 1)
  })
}

test('Walking to the acacia selects a reachable shoot instead of nearby grass', () => {
  const { play, tick, writes, food } = simulation()
  play.evolve()
  for (let i = 0; i < 18; i++) play.update(0.1, still)
  for (let i = 0; i < 20; i++) play.update(0.1, { ...still, horizontal: -1, vertical: -1 })
  for (let i = 0; i < 6; i++) play.update(0.1, still)
  const {
    position: [x, , z],
    angle,
    time,
  } = tick(0)
  assert.equal(food.find(animal.rig[0], x, z, angle, time).leaves, false)
  play.eat()
  const contact = tick(biteTime)
  assert.equal(contact.feeding.leaves, true)
  verifyContact(contact)
  assert.equal(tick(0.21).eatLabel, '냠냠')
  assert.equal(writes.size, 1)
  const branch = [...writes.values()][0]
  assert.ok(branch.leaves && branch.size < 0.5)
})

test('A cut blade is unavailable in every copy of the same tile until it regrows', () => {
  const { food } = simulation()
  const rig = animal.rig[0]
  const { plot, i } = food.find(rig, 0, 0, 2.81, 0)
  const one = pasture()
  one.add(plot.data.slice(i, i + 9), false, () => {})
  const target = one.find(rig, tile, -tile, 2.81, 0)
  assert.ok(target)
  assert.equal(one.bite(target, [0, 0, 0], biteTime), false)
  assert.equal(one.bite(target, target.target, biteTime), true)
  assert.equal(one.bite(target, target.target, biteTime), false)
  assert.equal(one.find(rig, 0, 0, 2.81, 0), undefined)
  one.grow(biteTime + 11)
  assert.ok(one.find(rig, 0, 0, 2.81, 0))
})

test('Moving, evolving and missing the plant cancel an unfinished bite', () => {
  for (const interrupt of ['walk', 'evolve', 'miss']) {
    const { play, food, tick, writes } = simulation()
    play.eat()
    tick(0.92)
    if (interrupt === 'walk') play.cancel()
    if (interrupt === 'evolve') play.evolve()
    if (interrupt === 'miss') {
      // A competing consumer just removed the reserved plant.
      food.bite = () => false
      play.update(0.37, still)
    }
    const after = tick(0.12, interrupt === 'walk' ? { ...still, horizontal: 1 } : still)
    assert.ok(after.feeding.weight > 0 && after.feeding.weight < 1)
    if (interrupt === 'walk') assert.ok(after.speed > 0)
    if (interrupt === 'evolve') {
      play.eat()
      assert.ok(after.age > 0)
    }
    assert.equal(tick(0.35).feeding, undefined)
    const finished = tick(4)
    if (interrupt !== 'evolve') assert.equal(finished.age, 0)
    assert.equal(writes.size, 0)
  }
  const empty = game(animal, spin, pasture())
  empty.eat()
  assert.equal(empty.update(0, still).eatLabel, '멀어요')
  assert.equal(empty.update(1, still).eatLabel, '먹기')
})

test('Each successful mouthful grows the standing mesh smoothly without a spin or camera pull-back', () => {
  const { play, tick } = simulation()
  function crown() {
    let top = 0
    for (let i = 1; i < animal.vertices.length; i += 12) top = Math.max(top, animal.vertices[i])
    return top
  }
  let standing = tick(0),
    top = crown()
  for (let n = 0; n < 8; n++) {
    play.eat()
    play.eat()
    const contact = tick(biteTime)
    verifyContact(contact)
    assert.equal(contact.age, standing.age)
    const swallow = tick(0.59)
    assert.equal(swallow.age, standing.age)
    const growing = tick(0.94)
    assert.ok(growing.age > standing.age)
    assert.equal(growing.progress, 1)
    assert.equal(tick(0).age, growing.age)
    const taller = tick(1.25)
    assert.equal(taller.feeding, undefined)
    assert.ok(taller.age > growing.age)
    assert.equal(taller.distance, swallow.distance)
    assert.deepEqual(taller.center, growing.center)
    assert.equal(taller.angle, contact.angle)
    assert.equal(taller.age, (n + 1) / 8)
    const original = growth(taller.age)
    const pose = feedingRig(animal.rig, taller.age)
    assert.ok(Math.abs(pose.size - original.stature) < 1e-9)
    assert.ok(Math.abs(pose.leg - original.legExtension * original.stature) < 1e-9)
    assert.ok(crown() > top + 0.04)
    top = crown()
    standing = taller
  }
  assert.equal(standing.age, 1)
  assert.equal(standing.growing, true)
  play.eat()
  verifyContact(tick(biteTime))
  assert.equal(tick(4).age, 1)
  play.evolve()
  assert.equal(tick(spin.seconds).age, 0)
  assert.equal(tick(5).age, 0)
})

test('Only a confirmed bite survives a movement interrupt. Spin resumes at the current body size', () => {
  const { play, tick } = simulation()
  play.eat()
  tick(0.98)
  play.cancel()
  assert.equal(tick(4).age, 0)
  play.eat()
  tick(biteTime)
  play.cancel()
  const step = tick(1.32, { ...still, vertical: -1 })
  assert.ok(step.age > 0 && step.age < 1 && step.speed > 0)
  play.evolve()
  const start = tick(0)
  assert.equal(start.age, step.age)
  assert.equal(start.distance, step.distance)
  assert.equal(tick(spin.seconds).age, 1)
  play.evolve()
  assert.equal(tick(spin.seconds).age, 0)
  assert.equal(tick(5).age, 0)
})

// Replay the browser walk to the first acacia, then only press E.
// The target changes because the same giraffe can now reach the canopy.
test('Grazing unlocks leaves at the same position without using F', () => {
  const { play, tick } = simulation()
  for (let i = 0; i < 38; i++) play.update(0.1, { ...still, horizontal: -1, vertical: -1 })
  for (let i = 0; i < 6; i++) play.update(0.1, still)
  const start = tick(0)
  const targets = new Set()
  let state = start
  for (let i = 0; i < 12 && state.age < 1; i++) {
    play.eat()
    const before = state.age,
      began = state.time
    // Vary the frame interval so we also exercise contact between samples.
    const dt = i % 2 ? 1 / 24 : 0.1
    for (let frame = 1; frame < biteTime / dt; frame++) play.update(dt, still)
    state = tick(dt)
    assert.ok(state.feeding)
    if (!targets.size) assert.equal(state.feeding.leaves, false)
    targets.add(state.feeding.leaves)
    state = tick(dt)
    assert.equal(state.feeding.bitten, true)
    state = tick(4.25 - (state.time - began))
    assert.equal(state.progress, 1)
    assert.ok(state.position.every((p, j) => Math.abs(p - start.position[j]) < 1e-10))
    assert.ok(state.age > before)
  }
  assert.equal(targets.size, 2)
  assert.equal(state.age, 1)
})
