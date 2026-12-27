import assert from 'node:assert/strict'
import { rig } from '@everlight/rigging'
import { curve } from 'everlight-engine/curves'
import { constraint, type Rule } from 'everlight-engine/constraints'
import { transform, quat, type Vec3 } from 'everlight-engine/spatial'
import { check } from './check.js'
import {
  x,
  y,
  z,
  zero,
  xy,
  bad,
  negX,
  unit,
  quarter,
  invalid,
  identity,
  tx,
  turn,
  flat,
  plane,
  body,
  other,
  base,
  raised,
  otherBase,
  mirror,
  keys,
  near,
  vector,
} from './rig-data.js'
const param = rig.parameter('ratio', [0, 1], 'ratio')
const ch = rig.channel(param, 'tick'),
  angle = rig.channel(rig.parameter('angle', [-1, 1], 'rad'), 'tick')
const length = rig.channel(rig.parameter('length', [1, 2], 'ratio', 1), 'tick')
const shape = curve.linear({ x: 0, y: 0 }, { x: 1, y: Math.PI / 2 }, 'ratio', 'rad')
const target = { key: 'mid', axis: z, component: 'rotation' } as const
const driver = rig.map(ch, shape, target)
const handle = rig.control('handle', identity, tx)
const empty = rig.define(body)
const controls = rig.define(body, {
  controls: [handle],
  channels: [ch, angle, length],
  ports: ['ratio', 'angle', 'length'],
})
const bound = rig.bind(target, driver, controls)
const input = (value: number) => ({ ratio: { value, unit: 'ratio', clock: 'tick' } })
const pivots = keys.map((key) => ({ key, axis: z, radians: 1 }))
const finger = { key: 'mid', axis: z, limit: Math.PI / 2 }
const foot = { key: 'tip', point: xy, rotation: quarter }
const lock = rig.footPlant([foot], empty)
const ik = { value: raised, rules: lock.rules }
const frames = [
  { time: 1, value: base },
  { time: 2, value: raised },
]
check(
  226,
  () => assert.equal(rig.define(body, { controls: [handle] }).controls.length, 1),
  () => assert.deepEqual(rig.define(body).drivers, []),
  () => rig.define(body, { controls: [handle, handle] }),
)
check(
  227,
  () => vector(rig.control('c', tx, turn).local, turn),
  () => vector(rig.control('c', tx).local, identity),
  () => rig.control('c', flat),
)
check(
  228,
  () => near(rig.parameter('a', [0, 2], 'm', 1).initial, 1),
  () => near(rig.parameter('a', [0, 0], 'm').max, 0),
  () => rig.parameter('a', [1, 2], 'm'),
)
check(
  229,
  () => assert.equal(rig.channel(param, 'tick').clock, 'tick'),
  () => near(rig.channel(param, 'sample').param.initial, 0),
  () => rig.channel(param, ''),
)
check(
  230,
  () => assert.equal(rig.bind(target, driver, controls).drivers[0].target.key, 'mid'),
  () => assert.equal(rig.bind({ ...target, key: 'tip' }, driver, bound).drivers.length, 2),
  () => rig.bind(target, driver, bound),
)
check(
  231,
  () => near(rig.drive(input(0.5), controls).ratio.value, 0.5),
  () => near(rig.drive(input(1), controls).ratio.value, 1),
  () => rig.drive(input(1.1), controls),
)
check(
  232,
  () => assert.equal(rig.map(ch, shape, target).curve.unit, 'rad'),
  () => assert.equal(rig.map(ch, shape, { ...target, axis: negX }).target.axis[0], -1),
  () => rig.map(angle, shape, target),
)
check(
  233,
  () => near(rig.space(tx, tx)[12], 2),
  () => vector(rig.space(identity, turn), turn),
  () => rig.space([], tx),
)
check(
  234,
  () => near(rig.switchSpace(tx, transform.translation([3, 0, 0]), handle).local[12], 2),
  () => vector(rig.switchSpace(tx, tx, handle).local, identity),
  () => rig.switchSpace(flat, tx, handle),
)
check(
  235,
  () => assert.deepEqual(rig.group(['handle'], controls), [handle]),
  () => assert.deepEqual(rig.group([], controls), []),
  () => rig.group(['lost'], controls),
)
check(
  236,
  () =>
    vector(
      rig.mirror({ ...mirror, handle: 'handle' }, controls).controls[0].local,
      transform.translation(negX),
    ),
  () => assert.equal(rig.mirror({}, empty).controls.length, 0),
  () => rig.mirror({}, controls),
)
check(
  237,
  () => assert.deepEqual(rig.expose(['ratio'], controls).ports, ['ratio']),
  () => assert.deepEqual(rig.expose([], controls).ports, []),
  () => rig.expose(['lost'], controls),
)
check(
  238,
  () => assert.equal(rig.compose([empty, controls]).channels.length, 3),
  () => assert.deepEqual(rig.compose([empty]), empty),
  () => rig.compose([empty, rig.define(other)]),
)
check(
  239,
  () => vector(rig.evaluate(input(1), base, bound).value.locals.mid.rotation, quarter),
  () => vector(rig.evaluate({}, base, bound).value.locals.mid.rotation, unit),
  () => rig.evaluate({}, otherBase, bound),
)
check(
  240,
  () => near(rig.bake(frames, [1, 2], empty).duration, 1),
  () => near(rig.bake(frames, [2, 2], empty).duration, 0),
  () => rig.bake(frames, [0, 2], empty),
)
check(
  241,
  () => assert.equal(rig.validate(bound).drivers.length, 1),
  () => assert.deepEqual(rig.validate(empty), empty),
  () => rig.validate({ ...bound, channels: [] }),
)
check(
  247,
  () => assert.equal(rig.footRoll(ch, pivots, controls).drivers.length, 3),
  () =>
    vector(
      rig.evaluate(input(0), base, rig.footRoll(ch, pivots, controls)).value.locals.tip.rotation,
      unit,
    ),
  () => rig.footRoll(ch, [], controls),
)
check(
  248,
  () =>
    vector(
      rig.evaluate(input(1), base, rig.fingerCurl(ch, [finger], controls)).value.locals.mid.rotation,
      quarter,
    ),
  () => assert.equal(rig.fingerCurl(ch, [], controls).drivers.length, 0),
  () => rig.fingerCurl(ch, [finger, finger], controls),
)
check(
  249,
  () => near(curve.sample(rig.spineBend(angle, z, ['mid', 'tip'], controls).drivers[0].curve, 1), 0.5),
  () => near(curve.sample(rig.spineBend(angle, z, ['mid'], controls).drivers[0].curve, 1), 1),
  () => rig.spineBend(angle, z, ['root'], controls),
)
check(
  250,
  () =>
    near(
      curve.sample(
        rig.twistDistribution(angle, z, { mid: 0.4, tip: 0.6 }, controls).drivers[0].curve,
        1,
      ),
      0.4,
    ),
  () =>
    near(
      curve.sample(rig.twistDistribution(angle, z, { mid: 0, tip: 1 }, controls).drivers[0].curve, -1),
      0,
    ),
  () => rig.twistDistribution(angle, z, { mid: 0.6 }, controls),
)
check(
  251,
  () => assert.equal(rig.stretchLimb(length, ['mid', 'tip'], controls).drivers.length, 2),
  () => near(curve.sample(rig.stretchLimb(length, ['tip'], controls).drivers[0].curve, 1), 0),
  () => rig.stretchLimb(length, ['tip', 'mid'], controls),
)
check(
  252,
  () =>
    near(
      quat.angle(unit, rig.ikFkBlend(0.5, base, { value: raised, rules: [] }).value.locals.mid.rotation),
      Math.PI / 4,
    ),
  () => vector(rig.ikFkBlend(1, base, ik).value.locals.mid.rotation, quarter),
  () => rig.ikFkBlend(0, base, ik),
)
check(
  253,
  () => assert.equal(rig.lookAt('tip', z, empty).rules[0].kind, 'aim'),
  () => assert.equal(rig.lookAt('root', x, empty, x).rules.length, 1),
  () => rig.lookAt('lost', x, empty),
)
check(
  254,
  () => assert.equal(rig.footPlant([foot], empty).rules.filter((r) => r.hard).length, 2),
  () => assert.equal(rig.footPlant([], empty).rules.length, 0),
  () => rig.footPlant([foot, foot], empty),
)
check(
  255,
  () => near(rig.corrective(0.5, shape), Math.PI / 4),
  () => near(rig.corrective(-1, shape), 0),
  () => rig.corrective(NaN, shape),
)

const state = {
  frames: {
    o: identity,
    x: tx,
    y: transform.translation(y),
    z: transform.translation(z),
    n: transform.translation(negX),
    r: turn,
  },
  values: { v: 1 },
}
const value = (r: Rule) => constraint.residual(state, r).raw
const sum = (rules: readonly Rule[]) => rules.reduce((s, r) => s + value(r), 0)
const pos = constraint.position('p', 'o', x)
const rect: Vec3[] = [
  [-1, 0, -1],
  [1, 0, -1],
  [1, 0, 1],
  [-1, 0, 1],
]
const tetra = ['o', 'x', 'y', 'z'] as const
check(
  265,
  () => near(value(constraint.position('p', 'o', x)), 1),
  () => near(value(constraint.position('p', 'o', zero)), 0),
  () => constraint.position('p', 'o', bad),
)
check(
  266,
  () => near(value(constraint.rotation('q', 'r', unit)), Math.PI / 2),
  () => near(value(constraint.rotation('q', 'r', quarter)), 0),
  () => constraint.rotation('q', 'o', invalid),
)
check(
  267,
  () => near(sum(constraint.transform('t', 'o', tx)), 1),
  () => near(sum(constraint.transform('t', 'x', tx)), 0),
  () => constraint.transform('t', 'o', flat),
)
check(
  268,
  () => near(value(constraint.distance('d', 'x', 'o', 2)), 1),
  () => near(value(constraint.distance('d', 'x', 'o', 0)), 1),
  () => constraint.distance('d', 'x', 'o', -1),
)
check(
  269,
  () => near(value(constraint.angle('a', 'r', 'o', 0)), Math.PI / 2),
  () => near(value(constraint.angle('a', 'o', 'o', 0)), 0),
  () => constraint.angle('a', 'o', 'x', NaN),
)
check(
  270,
  () => near(value(constraint.axis('a', 'x', y)), 1),
  () => near(value(constraint.axis('a', 'x', x)), 0),
  () => constraint.axis('a', 'x', zero),
)
check(
  271,
  () => near(value(constraint.plane('p', 'n', plane, 'above')), 1),
  () => near(value(constraint.plane('p', 'o', plane)), 0),
  () => constraint.plane('p', 'o', { normal: zero, offset: 0 }),
)
check(
  272,
  () => near(value(constraint.aim('a', 'o', y, x)), Math.PI / 2),
  () => near(value(constraint.aim('a', 'o', x, x)), 0),
  () => value(constraint.aim('a', 'o', x, zero)),
)
check(
  273,
  () => near(sum(constraint.parent('p', 'o', tx, 'o')), 1),
  () => near(sum(constraint.parent('p', 'o', tx, 'x')), 0),
  () => sum(constraint.parent('p', 'o', flat, 'x')),
)
check(
  274,
  () => near(value(constraint.limit('l', 'v', -1, 0.5)), 0.5),
  () => near(value(constraint.limit('l', 'v', 1, 1)), 0),
  () => constraint.limit('l', 'v', 1, 0),
)
check(
  275,
  () => near(sum(constraint.hinge('h', 'o', 'r', z, [0, Math.PI / 4])), Math.PI / 4),
  () => near(sum(constraint.hinge('h', 'o', 'r', z, [0, Math.PI / 2])), 0),
  () => constraint.hinge('h', 'o', 'r', zero, [0, 1]),
)
check(
  276,
  () => near(sum(constraint.ballSocket('b', 'o', 'r', Math.PI / 4)), Math.PI / 4),
  () => near(sum(constraint.ballSocket('b', 'o', 'o', 0)), 0),
  () => constraint.ballSocket('b', 'o', 'r', -1),
)
check(
  277,
  () => near(value(constraint.pole('p', ['o', 'y', 'x'], z)), Math.PI / 2),
  () => near(value(constraint.pole('p', ['o', 'y', 'x'], y)), 0),
  () => value(constraint.pole('p', ['o', 'y', 'x'], x)),
)
check(
  278,
  () => near(value(constraint.path('a', 'o', [zero, x, xy], 0.5)), 1),
  () => near(value(constraint.path('a', 'x', [zero, x], 1)), 0),
  () => constraint.path('a', 'x', [zero, zero], 0),
)
check(
  279,
  () => near(value(constraint.surface('s', 'o', plane, 0.5)), 0.5),
  () => near(value(constraint.surface('s', 'x', plane, 1)), 0),
  () => constraint.surface('s', 'o', plane, NaN),
)
check(
  280,
  () => near(value(constraint.collision('c', 'o', 'x', 1.5)), 0.5),
  () => near(value(constraint.collision('c', 'o', 'x', 1)), 0),
  () => constraint.collision('c', 'o', 'x', -1),
)
check(
  281,
  () => near(value(constraint.balance('b', 'x', rect, 0.25)), 0.25),
  () => near(value(constraint.balance('b', 'x', rect, 0)), 0),
  () => constraint.balance('b', 'o', [zero, x], 0),
)
check(
  282,
  () => near(sum(constraint.symmetry('s', [['x', 'n']], plane)), 0),
  () => assert.equal(constraint.symmetry('s', [], plane).length, 0),
  () => sum(constraint.symmetry('s', [['x', 'o']], { normal: zero, offset: 0 })),
)
check(
  283,
  () => near(value(constraint.volume('v', tetra, 0)), 1 / 6),
  () => near(value(constraint.volume('v', tetra, 1 / 6)), 0),
  () => constraint.volume('v', tetra, NaN),
)
check(
  284,
  () => near(value(constraint.stretch('s', 'x', 'o', 1, 2)), 1),
  () => near(value(constraint.stretch('s', 'x', 'o', 1, 0)), 1),
  () => constraint.stretch('s', 'x', 'o', 0, 1),
)
check(
  285,
  () => near(value(constraint.bend('b', tetra, 0)), Math.PI / 2),
  () => near(value(constraint.bend('b', ['o', 'y', 'x', 'n'], 0)), 0),
  () => value(constraint.bend('b', ['o', 'x', 'n', 'y'], 1)),
)
check(
  286,
  () => near(value(constraint.twist('t', 'r', z, 0, Math.PI / 4)), Math.PI / 4),
  () => near(value(constraint.twist('t', 'r', z, 0, Math.PI / 2)), 0),
  () => constraint.twist('t', 'r', z, 2, 1),
)
check(
  287,
  () => near(constraint.weight(3, pos).weight, 3),
  () => near(constraint.weight(0, pos).weight, 0),
  () => constraint.weight(-1, pos),
)
check(
  288,
  () => assert.equal(constraint.priority(2, pos).tier, 2),
  () => assert.equal(constraint.priority(0, pos).tier, 0),
  () => constraint.priority(0.5, pos),
)
check(
  289,
  () => near(constraint.compliance(0.01, pos).compliance!, 0.01),
  () => near(constraint.compliance(0, pos).compliance!, 0),
  () => constraint.compliance(-1, pos),
)
check(
  290,
  () => near(constraint.tolerance(0.1, pos).tolerance, 0.1),
  () => near(constraint.tolerance(0, pos).tolerance, 0),
  () => constraint.tolerance(-1, pos),
)
check(
  291,
  () => assert.equal(constraint.enable(false, pos, 'hidden').reason, 'hidden'),
  () => assert.equal(constraint.enable(true, constraint.enable(false, pos)).reason, undefined),
  () => constraint.enable(false, pos, ''),
)
check(
  292,
  () => near(constraint.residual(state, pos).normalized, 1),
  () => near(constraint.residual(state, constraint.enable(false, pos)).raw, 0),
  () => constraint.residual({ frames: {}, values: {} }, pos),
)
