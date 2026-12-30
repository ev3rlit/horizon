import assert from 'node:assert/strict'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import { trajectory } from '@everlight/trajectory'
import { gait, locomotion } from '@everlight/locomotion'
import { balance, contact } from '@everlight/contact'
import { check } from './check.js'
const z: Vec3 = [0, 0, 0],
  x: Vec3 = [1, 0, 0],
  y: Vec3 = [0, 1, 0],
  bad: Vec3 = [NaN, 0, 0]
const a = { position: z, time: 0 },
  b = { position: x, time: 1 },
  c = { position: [1, 1, 0] as Vec3, time: 2 }
const path = trajectory.define([a, b, c]),
  flat = trajectory.define([a, { ...b, position: z }])
check(
  771,
  () => assert.equal(trajectory.define([a, b, c], 'deck', 'walk').space, 'deck'),
  () => assert.equal(trajectory.define([a, b]).axes[0].keys.length, 2),
  () => trajectory.define([a, a]),
)
check(
  772,
  () => assert.equal(trajectory.fromPath([z, x], 2).axes[0].keys[1].x, 0.5),
  () => assert.equal(trajectory.fromPath([a, b]).clock, 's'),
  () => trajectory.fromPath([z, z], 2),
)
check(
  773,
  () => assert.equal(trajectory.fromVelocity(x, x, 2).axes[0].keys[1].y, 3),
  () => assert.equal(trajectory.fromVelocity(z, z, 1).axes[0].keys[1].y, 0),
  () => trajectory.fromVelocity(x, y, 0),
)
check(
  774,
  () => assert.deepEqual(trajectory.predict(z, x, 2, y), [2, 2, 0]),
  () => assert.deepEqual(trajectory.predict(x, y, 0), x),
  () => trajectory.predict(x, y, -1),
)
check(
  775,
  () => assert.equal(trajectory.sample(path, 0.5)[0], 0.5),
  () => assert.deepEqual(trajectory.sample(path, 2), [1, 1, 0]),
  () => trajectory.sample(path, NaN),
)
check(
  776,
  () => assert.deepEqual(trajectory.velocity(path, 0.5), x),
  () => assert.deepEqual(trajectory.velocity(path, 2), y),
  () => trajectory.velocity(path, Infinity),
)
check(
  777,
  () => assert.deepEqual(trajectory.acceleration(path, 1, 0.5), [-1, 1, 0]),
  () => assert.deepEqual(trajectory.acceleration(path, 0), z),
  () => trajectory.acceleration(path, -1),
)
check(
  778,
  () => assert.equal(trajectory.curvature(path, 1, 0.5), 1),
  () => assert.equal(trajectory.curvature(path, 0), 0),
  () => trajectory.curvature(flat, 0),
)
check(
  779,
  () => assert.ok(trajectory.smooth(path).axes[0].keys[1].y < 1),
  () => assert.equal(trajectory.smooth(path, 0), path),
  () => trajectory.smooth(path, -1),
)
check(
  780,
  () => assert.deepEqual(trajectory.limitSpeed(x, 0.5), [0.5, 0, 0]),
  () => assert.deepEqual(trajectory.limitSpeed(x, 0), z),
  () => trajectory.limitSpeed(bad, 1),
)
check(
  781,
  () => assert.deepEqual(trajectory.limitAcceleration(z, x, 2, 0.25), [0.5, 0, 0]),
  () => assert.deepEqual(trajectory.limitAcceleration(z, x, 0, 1), z),
  () => trajectory.limitAcceleration(z, x, 1, 0),
)
check(
  782,
  () => assert.equal(trajectory.project(path, 1, 3).axes[1].keys[0].y, 3),
  () => assert.equal(trajectory.project(path, 0, 0).axes[0].keys[1].y, 0),
  () => trajectory.project(path, 1, Infinity),
)
check(
  783,
  () => assert.equal(trajectory.blend(path, path, 0.25).axes[1].keys[2].y, 1),
  () => assert.equal(trajectory.blend(path, path, 0).space, 'world'),
  () => trajectory.blend(path, { ...path, space: 'boat' }, 1),
)
check(
  784,
  () => assert.deepEqual(trajectory.distance([0.5, 1.5], path), { length: 1, error: 0 }),
  () => assert.equal(trajectory.distance([1, 1], path).length, 0),
  () => trajectory.distance([0, 3], path),
)

const l = gait.limb('left', 0),
  r = gait.limb('right', 0.5),
  walk = gait.define(1, [l, r])
const deck = { id: 'deck', world: transform.identity(), generation: 0 },
  invalid = { ...deck, generation: -1 }
check(
  798,
  () => assert.equal(gait.define(2, [l, r]).limbs.length, 2),
  () => assert.equal(gait.define(1, [l]).limbs.length, 1),
  () => gait.define(1, [r, r]),
)
check(
  799,
  () => assert.equal(gait.phase(walk, r, 0.25), 0.75),
  () => assert.equal(gait.phase(walk, r, 0.5), 0),
  () => gait.phase(walk, l, NaN),
)
check(
  800,
  () => assert.equal(gait.cycle({ ...walk, hz: 2 }), 0.5),
  () => assert.equal(gait.cycle({ ...walk, hz: 0.5 }), 2),
  () => gait.cycle({ ...walk, hz: 0 }),
)
check(
  801,
  () => assert.equal(gait.limb('foot', 0.3, 0.7).duty, 0.7),
  () => assert.equal(gait.limb('foot', 0).offset, 0),
  () => gait.limb('', 0.2),
)
check(
  802,
  () => assert.equal(gait.stride(walk, 2), 2),
  () => assert.equal(gait.stride(walk, 0), 0),
  () => gait.stride(walk, -1),
)
check(
  803,
  () => assert.equal(gait.frequency(4, 2), 2),
  () => assert.equal(gait.frequency(0, 2), 0),
  () => gait.frequency(1, 0),
)
check(
  804,
  () => assert.equal(gait.dutyFactor(l, 0.7).duty, 0.7),
  () => assert.equal(gait.dutyFactor(l, 0.01).offset, 0),
  () => gait.dutyFactor(l, 1),
)
check(
  805,
  () => assert.equal(gait.phaseOffset(l, 0.5).offset, 0.5),
  () => assert.equal(gait.phaseOffset(r, 0).offset, 0),
  () => gait.phaseOffset(l, 1),
)
check(
  806,
  () => assert.deepEqual(gait.stance(walk, 0.2), ['left']),
  () => assert.deepEqual(gait.stance(walk, 0.5), ['right']),
  () => gait.stance(walk, NaN),
)
check(
  807,
  () => assert.deepEqual(gait.swing(walk, 0.2), ['right']),
  () => assert.deepEqual(gait.swing(walk, 0.5), ['left']),
  () => gait.swing(walk, Infinity),
)
check(
  808,
  () => assert.deepEqual(gait.footTrajectory(z, x, 1, 0.5), [0.5, 1, 0]),
  () => assert.deepEqual(gait.footTrajectory(z, x, 1, 1), x),
  () => gait.footTrajectory(z, x, -1, 0),
)
check(
  809,
  () => assert.equal(gait.transition(walk, { ...walk, hz: 3 }, 0.5).hz, 2),
  () => assert.deepEqual(gait.transition(walk, walk, 0), walk),
  () => gait.transition(walk, gait.define(1, [l]), 0.5),
)
check(
  810,
  () => assert.equal(gait.adapt(walk, 2, 1).hz, 2),
  () => assert.equal(gait.adapt(walk, 1, 2).hz, 0.5),
  () => gait.adapt(walk, 1, 0),
)
check(
  811,
  () => assert.equal(locomotion.steer(z, x, 0.5, 1)[0], 0.5),
  () => assert.deepEqual(locomotion.steer(x, y, 0, 1), x),
  () => locomotion.steer(x, z, -1, 1),
)
check(
  812,
  () => assert.equal(locomotion.turn(0, 1, 0.25), 0.25),
  () => assert.equal(locomotion.turn(1, 0, 0), 1),
  () => locomotion.turn(0, 1, -1),
)
check(
  813,
  () => assert.equal(locomotion.stop(x, 1, 0.5)[0], 0.5),
  () => assert.deepEqual(locomotion.stop(x, 2, 1), z),
  () => locomotion.stop(x, -1, 1),
)
check(
  814,
  () => assert.deepEqual(locomotion.step(walk, 0, deck, { left: x }).goals.left, x),
  () => assert.deepEqual(locomotion.step(walk, 0.5, deck, { right: y }).goals.right, y),
  () => locomotion.step(walk, 0, deck, {}),
)
check(
  815,
  () => assert.equal(trajectory.predict(z, y, 1, [0, -3, 0])[1], 1 - 3 / 2),
  () => assert.deepEqual(trajectory.predict(x, y, 0, [0, -3, 0]), x),
  () => trajectory.predict(x, y, -1, [0, -3, 0]),
)
check(
  816,
  () => assert.deepEqual(locomotion.land(deck, x).local, x),
  () => assert.equal(locomotion.land(deck, z).generation, 0),
  () => locomotion.land(invalid, x),
)

const anchor = contact.lock(deck, x),
  square = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const
check(
  822,
  () => assert.equal(contact.detect(x, y, 1), false),
  () => assert.equal(contact.detect(x, x, 0), true),
  () => contact.detect(x, x, -1),
)
check(
  823,
  () =>
    assert.deepEqual(contact.project({ ...deck, world: transform.translation(y) }, anchor), [1, 1, 0]),
  () => assert.deepEqual(contact.project(deck, anchor), x),
  () => contact.project({ ...deck, generation: 1 }, anchor),
)
check(
  824,
  () => assert.deepEqual(contact.normal([0, 3, 0]), y),
  () => assert.deepEqual(contact.normal(x), x),
  () => contact.normal(z),
)
check(
  825,
  () =>
    assert.deepEqual(contact.lock({ ...deck, world: transform.translation(y) }, x).local, [1, -1, 0]),
  () => assert.deepEqual(contact.lock(deck, z).local, z),
  () => contact.lock(invalid, x),
)
check(
  826,
  () => assert.deepEqual(contact.release([anchor], anchor), []),
  () => assert.deepEqual(contact.release([], anchor), []),
  () => contact.release([anchor], { ...anchor, local: bad }),
)
check(
  827,
  () => assert.equal(contact.plan(deck, [x, y]).length, 2),
  () => assert.deepEqual(contact.plan(deck, []), []),
  () => contact.plan(invalid, [z]),
)
check(
  828,
  () => assert.deepEqual(contact.predict(x, y, 1), [1, 1, 0]),
  () => assert.deepEqual(contact.predict(x, z, 0), x),
  () => contact.predict(z, y, -1),
)
check(
  829,
  () => assert.equal(contact.slip(deck, anchor, z), 1),
  () => assert.equal(contact.slip(deck, anchor, [1, 1, 0]), 0),
  () => contact.slip(deck, anchor, x, z),
)
check(
  830,
  () => assert.equal(contact.supportPolygon(square).length, 4),
  () => assert.equal(contact.supportPolygon([[1, 1]], true).length, 1),
  () => contact.supportPolygon([]),
)
check(
  831,
  () =>
    assert.deepEqual(
      balance.centerOfMass([
        { mass: 1, point: z },
        { mass: 3, point: x },
      ]),
      [0.75, 0, 0],
    ),
  () => assert.deepEqual(balance.centerOfMass([{ mass: 1, point: y }]), y),
  () => balance.centerOfMass([{ mass: 0, point: z }]),
)
check(
  832,
  () => assert.deepEqual(balance.project(y, [1, -1, 0]), [1, 0]),
  () => assert.deepEqual(balance.project(z), [0, 0]),
  () => balance.project(y, x),
)
check(
  833,
  () => assert.equal(balance.margin(square, [0, 0]), 1),
  () => assert.equal(balance.margin(square, [1, 1]), 0),
  () => balance.margin(square, [NaN, 1]),
)
check(
  834,
  () => assert.deepEqual(balance.adjust(square, [2, 0]), [1, 0]),
  () => assert.deepEqual(balance.adjust(square, [1, 1]), [1, 1]),
  () => balance.adjust([], [0, 0]),
)
check(
  835,
  () => assert.deepEqual(balance.recover(square, [2, 0]), [-1, 0]),
  () => assert.deepEqual(balance.recover(square, [1, 1]), [0, 0]),
  () => balance.recover([], [1, 0]),
)
check(
  836,
  () => assert.ok(balance.validate(square, { center: y, velocity: z }).dynamicStable),
  () => assert.ok(balance.validate(square, [1, 1])),
  () => balance.validate(square, { center: z, velocity: x }),
)
