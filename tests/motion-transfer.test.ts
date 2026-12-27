import assert from 'node:assert/strict'
import test from 'node:test'
import { quat, transform, type Vec3 } from 'everlight-engine/spatial'
import { skeleton as sk } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { retarget } from '@everlight/retarget'
import { motion } from '@everlight/procedural-motion'
const x: Vec3 = [1, 0, 0],
  y: Vec3 = [0, 1, 0],
  z: Vec3 = [0, 0, 1],
  zero: Vec3 = [0, 0, 0]
const source = sk.role(
  'tip',
  'hand',
  sk.define('A', [
    sk.joint('root', null),
    sk.joint('mid', 'root', { translation: x }),
    sk.joint('tip', 'mid', { translation: x }),
  ]),
)
const target = sk.scale(2, source)
const mapping = retarget.map(source, target, { root: 'root', mid: 'mid', tip: 'tip' })
const rest = pose.rest(source)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, JSON.stringify([a, b]))
test('J | transfer rest/axes, scale root displacement, keep source event keys and reject ambiguity', () => {
  const ambiguous = sk.role('mid', 'hand', target)
  assert.equal(retarget.autoMap(['hand'], [], source, ambiguous).mapping, null)
  assert.throws(() => retarget.map(source, target, { root: 'tip', mid: 'tip' }), /duplicate/)
  const changed = pose.set(
    'root',
    { translation: x, rotation: quat.fromAxisAngle(x, Math.PI / 2), scale: [1, 1, 1] },
    rest,
  )
  const aligned = retarget.alignAxes(
    { root: quat.fromAxisAngle(z, Math.PI / 2) },
    retarget.scaleTranslation(2, ['root'], mapping),
  )
  const frames = retarget.clip(aligned, [
    { time: 0, value: rest, marker: 'start' },
    { time: Math.fround(1 / 30), value: changed, marker: 'step' },
  ])
  assert.deepEqual(frames[0].value.locals, pose.rest(target).locals)
  assert.equal(frames[1].time, Math.fround(1 / 30))
  assert.equal(frames[1].marker, 'step')
  near(frames[1].value.locals.root.translation[1], 2)
  near(quat.angle(frames[1].value.locals.root.rotation, quat.fromAxisAngle(y, Math.PI / 2)), 0)
  assert.throws(() => retarget.pose(mapping, pose.rest(target)), /skeleton/)
})
test('J | contact is solved on the target limb, including unreachable distance', () => {
  const solve = (goal: Vec3) =>
    retarget.pose(mapping, rest, [{ chain: ['root', 'mid', 'tip'], goal, pole: y }])
  const reachable = solve([2, 2, 0])
  assert.equal(reachable.publishable, true)
  near(reachable.residuals[0].raw, 0)
  const far = solve([8, 0, 0])
  assert.equal(far.publishable, false)
  near(far.residuals[0].raw, 4)
})
test('L | wind to bend, seeded per-key noise, spring restore and delayed sample', () => {
  const sway = motion.sway(5, Math.PI / 20, z, { root: 1 }, rest)
  const g = pose.forward(pose.add(sway, 1, rest))
  near(transform.applyPoint(pose.at('mid', g), zero)[0], Math.SQRT1_2)
  const a = motion.noise(42, 17, 0.1, x, { root: 1, mid: 0.5 }, rest)
  assert.deepEqual(a, motion.noise(42, 17, 0.1, x, { mid: 0.5, root: 1 }, rest))
  const step = (state: { position: number; velocity: number }) => motion.spring(10, 2, 1, 1 / 60, state)
  const before = step({ position: 0, velocity: 0 })
  assert.deepEqual(step(before), step(structuredClone(before)))
  assert.equal(
    motion.lag(
      0.2,
      [
        { time: 0.2, value: 1 },
        { time: 0.5, value: 2 },
      ],
      0.6,
      0,
    ),
    1,
  )
  assert.throws(
    () =>
      motion.lag(
        0.2,
        [
          { time: 0.5, value: 1 },
          { time: 0.2, value: 2 },
        ],
        0.6,
        0,
      ),
    /history/,
  )
})
