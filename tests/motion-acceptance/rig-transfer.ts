import assert from 'node:assert/strict'
import { retarget } from '@everlight/retarget'
import { motion } from '@everlight/procedural-motion'
import { quat } from 'everlight-engine/spatial'
import { curve } from 'everlight-engine/curves'
import { check } from './check.js'
import {
  x,
  z,
  zero,
  xy,
  unit,
  invalid,
  quarter,
  keys,
  body,
  other,
  mirror,
  base,
  otherBase,
  raised,
  near,
  vector,
  total,
} from './rig-data.js'
const mapping = retarget.map(body, other, mirror),
  partial = retarget.map(body, other, { mid: 'mid' })
const anchor = { chain: keys, goal: xy, pole: z }
check(
  478,
  () => assert.equal(retarget.map(body, other, mirror).pairs.length, 3),
  () => assert.equal(retarget.map(body, other, {}).pairs.length, 0),
  () => retarget.map(body, other, { root: 'mid', mid: 'mid' }),
)
check(
  479,
  () => assert.equal(retarget.autoMap([], ['tip'], body, other).mapping?.pairs[0].target, 'tip'),
  () => assert.equal(retarget.autoMap(['missing'], [], body, other).mapping, null),
  () => retarget.autoMap([], ['tip', 'tip'], body, other),
)
check(
  480,
  () => near(retarget.chainMap(keys, keys, mapping)[1].weight, 1),
  () => near(retarget.chainMap(keys, keys, mapping)[0].weight, 0),
  () => retarget.chainMap(['root', 'tip'], keys, mapping),
)
check(
  481,
  () => assert.deepEqual(retarget.alignRest(mapping, raised, otherBase).restA, raised),
  () => assert.deepEqual(retarget.alignRest(mapping, base, otherBase).restB, otherBase),
  () => retarget.alignRest(mapping, otherBase, otherBase),
)
check(
  482,
  () => vector(retarget.alignAxes({ mid: quarter }, partial).pairs[0].axis, quarter),
  () => vector(retarget.alignAxes({}, partial).pairs[0].axis, unit),
  () => retarget.alignAxes({ mid: invalid }, partial),
)
check(
  483,
  () => near(retarget.scaleTranslation(2, ['mid'], partial).pairs[0].ratio, 2),
  () => near(retarget.scaleTranslation(2, [], partial).pairs[0].ratio, 1),
  () => retarget.scaleTranslation(0, ['mid'], partial),
)
check(
  484,
  () =>
    near(
      quat.angle(
        unit,
        retarget.distributeTwist(1, z, { root: 0.5, mid: 0.5 }, base).locals.mid.rotation,
      ),
      0.5,
    ),
  () => vector(retarget.distributeTwist(0, x, { root: 1 }, base).locals.root.rotation, unit),
  () => retarget.distributeTwist(1, x, { mid: 0.2 }, base),
)
check(
  485,
  () => assert.ok(retarget.preserveContact([anchor], mapping)[0].hard),
  () => assert.deepEqual(retarget.preserveContact([], mapping), []),
  () => retarget.preserveContact([anchor, anchor], mapping),
)
check(
  486,
  () => vector(retarget.pose(mapping, raised).value.locals.mid.rotation, quarter),
  () => assert.deepEqual(retarget.pose(mapping, base).value, otherBase),
  () => retarget.pose(mapping, otherBase),
)
check(
  487,
  () =>
    near(
      retarget.clip(mapping, [
        { time: 0.25, value: base },
        { time: 0.75, value: raised },
      ])[1].time,
      0.75,
    ),
  () => assert.deepEqual(retarget.clip(mapping, []), []),
  () =>
    retarget.clip(mapping, [
      { time: 1, value: base },
      { time: 1, value: raised },
    ]),
)
check(
  488,
  () => assert.equal(retarget.motion(mapping, { value: raised, event: 'step' }).event, 'step'),
  () =>
    assert.equal(
      retarget.motion(mapping, { value: base }, [{ ...anchor, goal: [5, 0, 0] }]).publishable,
      false,
    ),
  () => retarget.motion(mapping, { value: otherBase }),
)
check(
  489,
  () => assert.equal(retarget.validate(mapping).source, body),
  () => assert.equal(retarget.validate({ ...mapping, pairs: [] }).pairs.length, 0),
  () => retarget.validate({ ...mapping, restA: otherBase }),
)
check(
  490,
  () => assert.deepEqual(retarget.report(partial).unmappedSource, ['root', 'tip']),
  () => assert.deepEqual(retarget.report(mapping).unmappedTarget, []),
  total('Reporting a validated mapping always yields two lists, even without any paired keys.'),
)

const mask = { mid: 1 },
  prev = { position: 0, velocity: 0 }
const history = [
  { time: 0, value: 1 },
  { time: 1, value: 2 },
]
const ramp = curve.linear({ x: 0, y: 0 }, { x: 1, y: 1 })
check(
  747,
  () => vector(motion.oscillate(Math.PI / 2, z, mask, base).locals.mid.rotation, quarter),
  () => assert.deepEqual(motion.oscillate(1, x, {}, base), base),
  () => motion.oscillate(1, zero, mask, base),
)
check(
  748,
  () => vector(motion.sway(5, Math.PI / 10, z, mask, base).locals.mid.rotation, quarter),
  () => vector(motion.sway(0, 1, x, mask, base).locals.mid.rotation, unit),
  () => motion.sway(NaN, 1, x, mask, base),
)
check(
  749,
  () => near(motion.breathe(0.25, 1, x, 'mid', base).coefficients.inhale, 1),
  () => near(motion.breathe(0.75, 1, x, 'mid', base).coefficients.inhale, 0),
  () => motion.breathe(0.5, 1, x, 'missing', base),
)
check(
  750,
  () => near(motion.follow(2, 5, 0.5, 1, 0), 0.5),
  () => near(motion.follow(2, 5, 0, 1, 0), 0),
  () => motion.follow(2, 5, 0.5, 0, 0),
)
check(
  751,
  () => near(motion.lag(0.1, history, 1, 0), 1),
  () => near(motion.lag(0, history, 1, 0), 2),
  () => motion.lag(-1, history, 1, 0),
)
check(
  752,
  () => near(motion.spring(1, 0, 1, 1, prev).position, 0.5),
  () => near(motion.spring(0, 0, 1, 1, prev).position, 0),
  () => motion.spring(-1, 0, 1, 1, prev),
)
check(
  753,
  () => assert.deepEqual(motion.noise(7, 3, 0.1, x, mask, base), motion.noise(7, 3, 0.1, x, mask, base)),
  () => vector(motion.noise(7, 3, 0, x, mask, base).locals.mid.rotation, unit),
  () => motion.noise(0.5, 3, 0.1, x, mask, base),
)
check(
  754,
  () =>
    vector(
      motion.recoil('shot', [], Math.PI / 2, ramp, 1, z, mask, base).delta.locals.mid.rotation,
      quarter,
    ),
  () =>
    vector(motion.recoil('shot', ['shot'], 1, ramp, 1, z, mask, base).delta.locals.mid.rotation, unit),
  () => motion.recoil('', [], 1, ramp, 1, z, mask, base),
)
check(
  755,
  () =>
    assert.deepEqual(
      motion.shake(1, 2, ramp, 0.5, x, mask, base),
      motion.noise(1, 2, 0.5, x, mask, base),
    ),
  () => vector(motion.shake(1, 2, ramp, 0, x, mask, base).locals.mid.rotation, unit),
  () => motion.shake(1, 2, ramp, NaN, x, mask, base),
)
check(
  756,
  () => near(motion.anticipate(1, ramp, -0.5, 2), 1),
  () => near(motion.anticipate(1, ramp, 0, 2), 0),
  () => motion.anticipate(0, ramp, -1, 2),
)
check(
  757,
  () => near(motion.overshoot(0.25, ramp, 0.5, 2), 2.25),
  () => near(motion.overshoot(0, ramp, 1, 2), 2),
  () => motion.overshoot(-1, ramp, 1, 2),
)
check(
  758,
  () => near(motion.settle(1, 1, 1, prev).position, 0.25),
  () => near(motion.settle(0, 1, 1, prev).position, 0),
  () => motion.settle(-1, 1, 1, prev),
)
check(
  759,
  () => assert.deepEqual(motion.propagate(keys, 1, history, 1, 0), { root: 2, mid: 1, tip: 0 }),
  () => assert.deepEqual(motion.propagate([], 1, history, 1, 0), {}),
  () => motion.propagate(keys, -1, history, 1, 0),
)
check(
  760,
  () => near(motion.phaseOffset({ mid: 0.25 }, 0.5).mid, 0.75),
  () => near(motion.phaseOffset({ mid: 0.5 }, 0.5).mid, 0),
  () => motion.phaseOffset({ mid: NaN }, 0.5),
)
check(
  761,
  () =>
    near(
      quat.angle(unit, motion.distribute({ mid: 0.25, tip: 0.75 }, 1, x, base).locals.tip.rotation!),
      0.75,
    ),
  () => assert.deepEqual(Object.keys(motion.distribute({ mid: 0, tip: 1 }, 1, x, base).locals), ['tip']),
  () => motion.distribute({ mid: 0.2 }, 1, x, base),
)
