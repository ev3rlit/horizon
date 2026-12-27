import assert from 'node:assert/strict'
import { curve } from 'everlight-engine/curves'
import { transform, quat, type Mat4 } from 'everlight-engine/spatial'
import { clip, animation, motion } from '@everlight/motion'
import { pose } from '@everlight/pose'
import { trajectory } from '@everlight/trajectory'
import {
  base,
  raised,
  otherBase,
  body,
  flat,
  turn,
  identity,
  tx,
  x,
  y,
  zero,
  quarter,
  unit,
  vector,
  near,
} from './rig-data.js'
import { check } from './check.js'
const eq: typeof assert.deepEqual = assert.deepEqual
const a = { x: 0, y: 0 },
  m = { x: 0.5, y: 0.5 },
  b = { x: 1, y: 1 }
const linear = curve.keyframes([a, m, b])
const left = clip.define(1, { L: linear }, [
  { id: 'plant', at: 0.25 },
  { id: 'lift', at: 0.75 },
])
const right = clip.define(1, { R: linear })
const pair = clip.merge(left, right)
const follow = clip.retime(left, 2)
const [start, end] = clip.split(left, 0.25)
const marked = clip.define(1, { L: curve.keyframes([a, { x: 0.5, y: 1 }, b]) }, [
  { id: 'plant', at: 0.5 },
])
const patch = pose.patchOf(body, { mid: { rotation: quarter } })
const delta = pose.delta(base, raised)
const position = (t: Mat4) => transform.applyPoint(t, zero)
const invalid = identity.map(() => NaN) as unknown as Mat4
const path = trajectory.define([
  { time: 0, position: y },
  { time: 1, position: x },
])
check(
  415,
  () => eq(clip.define(1, { L: linear }).duration, 1),
  () => eq(clip.define(1, { L: linear }, [{ at: 1, id: 'last' }]).markers[0].at, 1),
  () => clip.define(1, { L: linear }, [left.markers[0], left.markers[0]]),
)
check(
  416,
  () => eq(clip.track([a, b]).keys, [a, b]),
  () => eq(clip.track([a]).axis, 's'),
  () => clip.track([a, a]),
)
check(
  417,
  () => eq(clip.channel('wrist', linear), { wrist: linear }),
  () => eq(Object.keys(clip.channel('__proto__', linear)), ['__proto__']),
  () => clip.channel('', linear),
)
check(
  418,
  () => {
    eq(clip.keyframe(0.5, 0.5), m)
    eq(curve.sample(clip.track([clip.keyframe(0, 0, 'smooth'), b]), 0.25), 0.15625)
  },
  () => eq(clip.keyframe(0, 0), a),
  () => clip.keyframe(0, NaN),
)
check(
  419,
  () => eq(clip.marker('plant', 0.25), left.markers[0]),
  () => eq(clip.marker('start', 0).at, 0),
  () => clip.marker('', 1),
)
check(
  420,
  () =>
    eq(
      clip.event(left, 1, 0).map((v) => v.id),
      ['lift', 'plant'],
    ),
  () => {
    eq(clip.event(left, 0.25, 0.75), [left.markers[1]])
    const rule = clip.event(left.markers[1], { foot: 'L' })
    eq(clip.event(left, 0.25, 0.75, [rule]), [{ id: 'lift', at: 0.75, payload: { foot: 'L' } }])
  },
  () => clip.event(right, 0, NaN),
)
check(
  421,
  () => eq(clip.sample(pair, 0.5), { L: 0.5, R: 0.5 }),
  () => eq(clip.sample(left, -1), { L: 0 }),
  () => clip.sample(right, NaN),
)
check(
  422,
  () =>
    eq(
      clip.trim(left, 0.25, 0.75).markers.map((v) => v.at),
      [0, 0.5],
    ),
  () => eq(clip.sample(clip.trim(left, 0, 0.25), 0.25).L, 0.25),
  () => clip.trim(left, 0.5, 0.5),
)
check(
  423,
  () =>
    eq(
      clip.split(left, 0.25).map((c) => c.markers.length),
      [1, 1],
    ),
  () => eq(clip.split(left, 0.75)[1].markers, []),
  () => clip.split(left, 1),
)
check(
  424,
  () => eq(clip.concat(start, end).markers, left.markers),
  () => eq(clip.sample(clip.concat(start, end), 0.25).L, 0.25),
  () => clip.concat(left, right),
)
check(
  425,
  () => eq(clip.reverse(left).markers[0], { at: 0.25, id: 'lift' }),
  () => eq(clip.sample(clip.reverse(left), 1).L, 0),
  () => clip.reverse(clip.define(1, { a: curve.step([a, b]) })),
)
check(
  426,
  () => {
    eq(clip.retime(left, 2).markers[0].at, 0.5)
    const mapped = clip.retime(left, curve.keyframes([a, b, { x: 2, y: 0 }], 's', 's'))
    eq(
      mapped.markers.map((m) => [mapped.markerSources[m.id], m.at]),
      [
        ['plant', 0.25],
        ['lift', 0.75],
        ['lift', 1.25],
        ['plant', 1.75],
      ],
    )
  },
  () => eq(clip.retime(left, 0.5).duration, 0.5),
  () => clip.retime(left, 0),
)
check(
  427,
  () => eq(clip.mirror(left, { L: 'R' }, { plant: 'rightPlant' }).markers[0].id, 'rightPlant'),
  () => eq(clip.mirror(pair, {}), pair),
  () => clip.mirror(pair, { L: 'R' }),
)
check(
  428,
  () => eq(Object.keys(clip.extract(pair, ['R', 'L']).channels), ['L', 'R']),
  () => eq(clip.extract(pair, ['L']), left),
  () => clip.extract(pair, ['lost']),
)
check(
  429,
  () => eq(Object.keys(clip.merge(left, right).channels), ['L', 'R']),
  () => eq(clip.merge(right, left).markers, left.markers),
  () => clip.merge(left, left),
)
check(
  430,
  () =>
    eq(
      clip.resample(left, [0.5]).channels.L.keys.map((k) => k.x),
      [0, 0.25, 0.5, 0.75, 1],
    ),
  () => eq(clip.resample(right, []).channels.R.keys.length, 2),
  () => clip.resample(left, [2]),
)
check(
  431,
  () => {
    const packed = clip.compress('linear-f32', 0.1, left)
    eq(clip.decompress(packed.blob).channels.L.keys, [a, b])
    eq(packed.loss.channels.L.contact, 0)
    const clipWithRotation = clip.define(1, {
      bend: curve.keyframes([a, { x: 0.5, y: 0.125 }, { x: 1, y: 0 }], 's', 'rad'),
    })
    const result = clip.compress('linear-f32', 0.125, clipWithRotation, {
      skeleton: body,
      bindings: [{ joint: 'root', channel: 'bend', component: 'rotation', axis: y }],
    })
    near(result.loss.world!.maximum, 4 * Math.sin(0.0625))
    near(result.loss.world!.upperBound, 0.25)
  },
  () => eq(clip.sample(clip.compress(left, 0), 0.25), { L: 0.25 }),
  () => clip.compress(marked, 1),
)
check(
  432,
  () => eq(clip.reduceKeys(left, 0.01).channels.L.keys.length, 2),
  () => eq(clip.reduceKeys(marked, 0.1).channels.L.keys.length, 3),
  () => clip.reduceKeys(left, -1),
)
check(
  433,
  () => {
    const baked = clip.bake(left, [0.5], 6)
    eq(baked.sourceRevision, 6)
    eq(baked.sampledAt, [0, 0.25, 0.5, 0.75, 1])
    eq(baked.loss.maximum, 0)
  },
  () => eq(clip.bake(left, [0, 1]).markers, left.markers),
  () => clip.bake(left, [NaN]),
)
check(
  434,
  () => eq(clip.validate(left), left),
  () => eq(clip.validate(right).markers, []),
  () => clip.validate({ ...right, channels: { R: { ...linear, keys: [b, a] } } }),
)
check(
  448,
  () => near(quat.angle(unit, animation.blend([1, 1], [base, raised]).locals.mid.rotation), Math.PI / 4),
  () => eq(animation.blend([1], [base]), base),
  () => animation.blend([0], [base]),
)
check(
  449,
  () => {
    near(quat.angle(unit, animation.crossfade(0.5, raised, base).locals.mid.rotation), Math.PI / 4)
    const fade = animation.crossfade(1, left, follow, { start: 3 })
    const frame = animation.transition(fade, { kind: 'advance', at: 3.5 })
    eq(frame.owner, 'to')
    eq(frame.value.L, 0.375)
    eq(
      frame.events.map((e) => e.id),
      ['plant'],
    )
  },
  () => eq(animation.crossfade(0, raised, base), base),
  () => animation.crossfade(1, otherBase, base),
)
check(
  450,
  () => eq(animation.blendSpace1D(2, 0, 4), 0.5),
  () => eq(animation.blendSpace1D(5, 0, 4), 1),
  () => animation.blendSpace1D(0, 0, 0),
)
check(
  451,
  () => eq(animation.blendSpace2D([0.25, 0.25], [0, 0], [1, 0], [0, 1]), [0.5, 0.25, 0.25]),
  () => eq(animation.blendSpace2D([1, 1], [0, 0], [1, 0], [0, 1], 'project'), [0, 0.5, 0.5]),
  () => animation.blendSpace2D([1, 1], [0, 0], [1, 0], [0, 1]),
)
check(
  452,
  () => eq(animation.blendSpaceND([[[0], [2]]], [1]).weights, [0.5, 0.5]),
  () =>
    eq(
      animation.blendSpaceND(
        [
          [[0], [1]],
          [[1], [2]],
        ],
        [1],
      ).cell,
      0,
    ),
  () => animation.blendSpaceND([[[1], [1]]], [1]),
)
check(
  453,
  () =>
    near(
      quat.angle(unit, animation.layer({ mid: 0.5 }, patch, 1, base).locals.mid.rotation),
      Math.PI / 4,
    ),
  () => eq(animation.layer({}, patch, 1, base), base),
  () => animation.layer({ mid: -1 }, patch, 1, base),
)
check(
  454,
  () => vector(animation.additive(delta, 1, base).locals.mid.rotation, quarter),
  () => eq(animation.additive(delta, 0, base), base),
  () => animation.additive(delta, 2, base),
)
check(
  455,
  () => {
    eq(animation.override(1, raised, base), raised)
    eq(animation.override({ mid: 1 }, patch, base), raised)
  },
  () => eq(animation.override(0, raised, base), base),
  () => animation.override(1, otherBase, base),
)
check(
  456,
  () => {
    eq(animation.transition(0.5, 1), 0.5)
    const state = animation.transition(true, { duration: 1, policy: 'replace' }, left, follow)
    const next = animation.transition(state, { kind: 'interrupt', at: 0.5, duration: 1, to: left })
    const restored = animation.transition(JSON.parse(JSON.stringify(next.state)), { kind: 'restore' })
    eq(restored.value, next.value)
    eq(restored.velocity, next.velocity)
    eq(restored.events, [])
  },
  () => eq(animation.transition(2, 1), 1),
  () => animation.transition(0, 0),
)
check(
  457,
  () => near(animation.inertialize(0, 1, 2, 3).velocity, 3),
  () => eq(animation.inertialize(1, 1, 2, 3), { offset: 0, velocity: 0 }),
  () => animation.inertialize(0, 1, NaN),
)
check(
  458,
  () => {
    eq(animation.synchronize(0.25, 0, 1, 1, 3), 1.5)
    eq(animation.synchronize(0.5, left, [follow, left]), [1, 0.5])
  },
  () => eq(animation.synchronize(0.5, left, [right], 'phase'), [0.5]),
  () => animation.synchronize(0.5, left, [right]),
)
check(
  459,
  () => eq(animation.alignMarkers(0.5, left, follow), 1),
  () => eq(animation.alignMarkers(0.25, left, follow), 0.5),
  () => animation.alignMarkers(0.5, left, clip.reverse(left)),
)
check(
  460,
  () => {
    eq(animation.select({ left, right }, 'right'), right)
    eq(animation.select(false, left, right), right)
  },
  () => eq(animation.select({ left }, 'left'), left),
  () => animation.select({ left }, 'constructor'),
)
check(
  461,
  () => eq(animation.sequence([0.5, 1.5], [start, end]).duration, 2),
  () => eq(animation.sequence(start, end).markers.length, 2),
  () => animation.sequence(left, left),
)
check(
  462,
  () => eq(animation.parallel(left, right), pair),
  () => eq(animation.parallel(right, left).duration, 1),
  () => animation.parallel(left, left),
)
check(
  496,
  () => {
    vector(position(motion.extractRoot(turn, tx)), [0, -1, 0])
    const result = motion.extractRoot(
      { x: true },
      { start: identity, previous: tx },
      transform.translation([2, 3, 4]),
    )
    vector(position(result.intent), x)
    vector(position(result.residual), [0, 3, 4])
  },
  () => eq(motion.extractRoot(tx, tx), identity),
  () => motion.extractRoot(flat, tx),
)
check(
  497,
  () => vector(position(motion.removeRoot(tx, identity)), [-1, 0, 0]),
  () => eq(motion.removeRoot(tx, tx), identity),
  () => motion.removeRoot(flat, tx),
)
check(
  498,
  () => {
    vector(position(motion.applyRoot(turn, tx)), y)
    vector(
      position(
        motion.applyRoot(
          { approved: true, owner: 'unit', tick: 2, matrix: tx },
          { owner: 'unit', tick: 1, matrix: turn },
        ).matrix,
      ),
      y,
    )
  },
  () => eq(motion.applyRoot(identity, tx), tx),
  () =>
    motion.applyRoot(
      { approved: true, owner: 'other', tick: 2, matrix: tx },
      { owner: 'unit', tick: 1, matrix: turn },
    ),
)
check(
  499,
  () => {
    vector(position(motion.accumulate(tx, turn)), x)
    vector(
      position(
        motion.accumulate([
          { delta: turn, direction: 1 },
          { delta: tx, direction: -1 },
        ]),
      ),
      [0, -1, 0],
    )
  },
  () => eq(motion.accumulate(tx, transform.inverse(tx)), identity),
  () => motion.accumulate(tx, invalid),
)
check(
  500,
  () => vector(position(motion.delta(tx, transform.translation(y))), [-1, 1, 0]),
  () => eq(motion.delta(identity, identity), identity),
  () => motion.delta(flat, identity),
)
check(
  501,
  () => {
    vector(motion.warp(x, y, 0.5), [1, 0.5, 0])
    vector(
      position(
        motion.warp(
          { placement: identity, at: 0, end: 1, dt: 0.5, remaining: tx },
          transform.translation([4, 5, 0]),
          tx,
        ),
      ),
      [2, 0, 0],
    )
  },
  () => vector(motion.warp(x, y, -1), x),
  () => motion.warp(x, y, NaN),
)
check(
  502,
  () => {
    vector(motion.orientationWarp(x, Math.PI / 2), [0, 0, -1])
    near(
      quat.angle(motion.orientationWarp(Math.PI, { mid: 0.5 }, base).locals.mid.rotation, unit),
      Math.PI / 2,
    )
  },
  () => vector(motion.orientationWarp(y, 0), y),
  () => motion.orientationWarp(x, Infinity),
)
check(
  503,
  () => {
    vector(motion.strideWarp([1, 1, 1], 2), [2, 1, 2])
    near(
      motion.strideWarp(
        1.5,
        [{ keys: ['root', 'mid', 'tip'], locked: [1, 1, 0], pole: y, policy: 'reject' }],
        base,
      ).rules[0].residual,
      0,
    )
  },
  () => vector(motion.strideWarp([1, 1, 1], 0), y),
  () => motion.strideWarp(x, -1),
)
check(
  504,
  () => {
    eq(motion.distanceMatch(1, 4), 0.25)
    eq(
      motion.distanceMatch(
        0.125,
        { start: 0, end: 1 },
        curve.hermite([a, { ...b, inSlope: 3 }], 's', 'm'),
      ),
      0.5,
    )
  },
  () => eq(motion.distanceMatch(5, 4), 1),
  () => motion.distanceMatch(0, 0),
)
check(
  505,
  () => eq(motion.speedMatch(2, 4), 0.5),
  () => eq(motion.speedMatch(2, 0, 'hold'), 0),
  () => motion.speedMatch(1, 0),
)
check(
  506,
  () => vector(position(motion.align(turn, tx)), [0, -1, 0]),
  () => eq(motion.align(identity, turn), turn),
  () => motion.align(flat, turn),
)
check(
  507,
  () => {
    eq(motion.stitch(start, end).markers, left.markers)
    const smooth = motion.stitch(right, right, { duration: 0.5 })
    near(clip.sample(smooth, 1).R, 1)
    near(clip.sample(smooth, 1.5).R, 0.5)
  },
  () => eq(clip.sample(motion.stitch(start, end), 0.25).L, 0.25),
  () => motion.stitch(left, left),
)
check(
  508,
  () => {
    vector(trajectory.sample(motion.project(path, 1, 0), 0.5), [0.5, 0, 0])
    vector(motion.project(path, 0.5, x), [0.5, -0.5, 0])
  },
  () => vector(motion.project(path, 1, x), [0.5, -0.5, 0]),
  () => motion.project(trajectory.fromVelocity(zero, zero, 1), 0.5, x),
)
