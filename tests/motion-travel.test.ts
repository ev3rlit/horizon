import test from 'node:test'
import assert from 'node:assert/strict'
import { quat, transform, type Vec3 } from 'everlight-engine/spatial'
import { trajectory } from '@everlight/trajectory'
import * as prediction from '@everlight/trajectory/predict'
import { gait, locomotion } from '@everlight/locomotion'
import { balance, contact } from '@everlight/contact'
import { motionDatabase, motionFeature, motionSearch } from '@everlight/motion-search'

function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-10, JSON.stringify({ a, b }))
}
test('M | arc length, locked samples and inward endpoint velocities retain the clock', () => {
  const path = trajectory.fromPath(
    [
      [0, 0, 0],
      [3, 0, 0],
      [3, 4, 0],
    ],
    2,
    'deck',
    'walk',
  )
  assert.equal(path.clock, 'walk')
  assert.deepEqual(trajectory.length(path), { length: 7, error: 0 })
  assert.deepEqual(trajectory.length(path, [1, 2]), { length: 2, error: 0 })
  assert.deepEqual(trajectory.sample(path, 1.5), [3, 0, 0])
  assert.deepEqual(trajectory.velocity(path, 3.5), [0, 2, 0])
  assert.deepEqual(trajectory.acceleration(path, 3.5), [0, 0, 0])
  assert.throws(() => trajectory.length(path, [-1, 2]), /span/)
  assert.throws(() =>
    trajectory.fromPath(
      [
        [0, 0, 0],
        [0, 0, 0],
      ],
      2,
    ),
  )
  const locked = trajectory.define([
    { time: 0, position: [0, 0, 0] },
    { time: 1, position: [0, 1, 0], locked: true },
    { time: 2, position: [0, 0, 0] },
  ])
  assert.deepEqual(trajectory.sample(trajectory.smooth(locked), 1), [0, 1, 0])
  assert.throws(() => trajectory.blend(path, { ...path, clock: 'other' }, 0.5), /clock/)
  assert.throws(() => trajectory.acceleration(path, 0, -1), /duration/)
  assert.throws(() => trajectory.limitAcceleration([1, 0, 0], [0, 0, 0], -1, -1))
  assert.throws(() => trajectory.limitSpeed([NaN, 0, 0], 1))
  assert.throws(() => trajectory.limitSpeed([1, 0, 0], Infinity))
  assert.equal('jump' in locomotion, false)
  assert.equal(prediction.predict, trajectory.predict)
  assert.deepEqual(prediction.predict([0, 0, 0], [0, 4, 0], 1, [0, -6, 0]), [0, 1, 0])
  assert.throws(() => prediction.predict([0, 0, 0], [1, 1, 0], -1), /trajectory.horizon/)
})
test('M | a projected deck point distinguishes tangential slip from normal lift', () => {
  const initial = { id: 'deck', generation: 2, world: transform.identity() }
  const anchor = contact.lock(initial, [1, 0, 0])
  const tilted = {
    ...initial,
    world: transform.trs([2, 3, 0], quat.fromAxisAngle([0, 0, 1], Math.PI / 2), [2, 1, 1]),
  }
  const p = contact.project(tilted, anchor)
  near(p[0], 2)
  near(p[1], 5)
  near(contact.slip(tilted, anchor, [2.75, 5, 0]), 0)
  near(contact.slip(tilted, anchor, [2.75, 5.5, 0]), 0.5)
  assert.throws(() => contact.project({ ...tilted, generation: 3 }, anchor), /stale/)
  assert.throws(() => contact.project({ ...tilted, world: transform.scale([1, 0, 1]) }, anchor))
  assert.throws(() => contact.normal([0, 0, 0]))
  assert.throws(() => contact.detect(p, p, -1))
  assert.throws(() => contact.detect(p, p, Infinity))
})
test('M | signed Euclidean distance at a hull corner agrees with nearest support', () => {
  const square = [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
    [0, 0],
    [1, 1],
  ] as const
  near(balance.margin(square, [2, 2]), -Math.SQRT2)
  near(balance.margin(square, [0.75, 0]), 0.25)
  assert.deepEqual(balance.adjust(square, [2, 2]), [1, 1])
  assert.deepEqual(balance.recover(square, [2, 2]), [-1, -1])
  assert.deepEqual(balance.project([0, 2, 3], [1, -1, 0]), [2, 3])
  assert.throws(() => balance.project([0, 2, 3], [1, 0, 0]), /parallel/)
  assert.throws(
    () =>
      contact.supportPolygon([
        [0, 0],
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
    /degenerate/,
  )
  assert.throws(() => balance.centerOfMass([{ point: [0, 0, 0], mass: Infinity }]))
  assert.throws(() => balance.margin(square, [NaN, 0]))
})
test('M | stance and swing partition every tick for two, four, six and eight feet', () => {
  const platform = { id: 'walkway', generation: 1, world: transform.identity() }
  for (const n of [2, 4, 6, 8]) {
    const limbs = Array.from({ length: n }, (_, i) => gait.limb('leg' + i, (i % 2) * 0.5))
    const g = gait.define(1, limbs)
    const feet: Record<string, Vec3> = Object.fromEntries(limbs.map((l) => [l.key, [0, 0, 0] as Vec3]))
    for (let tick = 0; tick <= 60; tick++) {
      const t = tick / 60,
        stance = gait.stance(g, t),
        swing = gait.swing(g, t)
      assert.equal(stance.length, n / 2)
      assert.equal(new Set([...stance, ...swing]).size, n)
      assert.equal(stance.includes('leg0'), tick < 30 || tick === 60)
      assert.deepEqual(Object.keys(locomotion.step(g, t, platform, feet).locks), stance)
    }
    assert.throws(() => locomotion.step(g, 0, platform, {}), /missingFoot/)
  }
  const a = gait.define(1, [gait.limb('L', 0.95)]),
    b = gait.define(2, [gait.limb('L', 0.05)])
  near(gait.transition(a, b, 0.5).limbs[0].offset, 0)
  assert.deepEqual(gait.transition(a, b, 1), b)
  assert.throws(() => gait.frequency(1, Infinity))
  assert.throws(() => gait.stride(a, -1))
  assert.throws(() => gait.footTrajectory([0, 0, 0], [1, 0, 0], 1, Infinity))
  assert.throws(() => locomotion.turn(0, 1, Infinity))
})
test('M | exact weighted ranking rejects invalid statistics even when filtering hides all rows', () => {
  const stats = { revision: 'v1', mean: [1, 2], scale: [2, 4], weights: [1, 4] }
  const rows = [
    { id: 'c', vector: [1, 2], contacts: ['L'], tags: ['blocked'] },
    { id: 'b', vector: [3, 2], contacts: ['L'] },
    { id: 'a', vector: [1, 4], contacts: ['L'] },
    { id: 'none', vector: [1, 2], contacts: [] },
  ]
  const query = { revision: 'v1', vector: [1, 2], required: ['L'], forbiddenTags: ['blocked'] }
  for (const order of [rows, [...rows].reverse()]) {
    const index = motionDatabase.index(stats, order)
    assert.deepEqual(motionSearch.nearest(index, query, 2), [
      { id: 'a', cost: 1 },
      { id: 'b', cost: 1 },
    ])
    assert.deepEqual(motionSearch.select(index, { ...query, current: 'b', switchCost: 0.5 }), {
      id: 'b',
      cost: 1,
    })
    assert.throws(
      () => motionSearch.rank(index, { ...query, required: ['R'], switchCost: NaN }),
      /switch/,
    )
    assert.throws(() => motionSearch.nearest(index, query, 0), /count/)
    assert.throws(
      () =>
        motionSearch.nearest(index, {
          ...query,
          vector: [1e154, 2],
          current: 'b',
          switchCost: Number.MAX_VALUE,
        }),
      /cost/,
    )
  }
  const index = motionDatabase.index(stats, rows)
  rows[1].vector[0] = 100
  stats.weights[0] = 2
  assert.deepEqual(motionSearch.nearest(index, query, 2), [
    { id: 'a', cost: 1 },
    { id: 'b', cost: 1 },
  ])
  assert.throws(() => motionDatabase.index({ ...stats, weights: [0, 0] }, rows), /weight/)
  assert.throws(() => motionDatabase.add(rows, rows[0]), /id/)
  assert.throws(() => motionFeature.weight([1, 0], [-1, 1]))
  assert.throws(() => motionFeature.velocity([1], [2], -1))
  assert.throws(() => motionFeature.velocity([1], [2], Infinity))
  assert.throws(() => motionFeature.contact(['L', 'R'], ['ghost']))
})
