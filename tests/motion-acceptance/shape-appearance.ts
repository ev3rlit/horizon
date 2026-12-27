import assert from 'node:assert/strict'
import { check } from './check.js'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { facial } from '@everlight/face'
import { strand } from '@everlight/strands'
import { morph } from '@everlight/deformation'
import { geometry } from 'everlight-engine/geometry'
import { curve } from 'everlight-engine/curves'
import { quat, type Vec3 } from 'everlight-engine/spatial'

const eq: typeof assert.deepEqual = assert.deepEqual
const O: Vec3 = [0, 0, 0],
  X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1]
const g = geometry.create({ key: 'head', positions: [O, X, Y], corners: [0, 1, 2] })
const profile = { channel: 'open', key: 'lip', kind: 'morph' } as const
const mapping = facial.phonemeMap('ko', { a: 'open' })
const cues = [{ phoneme: 'a', start: 0, end: 1, amount: 0.8, confidence: 0.5 }]
const hinge = {
  joint: 'jaw',
  base: pose.rest(skeleton.define('head', [skeleton.joint('jaw', null)])),
  axis: X,
  angle: 1,
}
const eyes = { L: { origin: O, forward: X, maxAngle: 1 } }
const limits = { from: { L: 0 }, hold: 0.25, elapsed: 0.75, speed: 1 }
const layer = { open: 0.5 },
  frame = { values: layer, saturation: {} }
const lip = morph.target('lip', g, { positions: [Y, O, O] })
check(
  966,
  () => eq(facial.define('face', ['open'], [profile]).bindings, [profile]),
  () => eq(facial.define('face', ['open'], []).bindings, []),
  () => facial.define('face', ['open'], [profile, profile]),
)
check(
  967,
  () => eq(facial.actionUnit('AU1', 'both', 0.5), { 'AU1.L': 0.5, 'AU1.R': 0.5 }),
  () => eq(facial.actionUnit('AU1', 'L', 0), { 'AU1.L': 0 }),
  () => facial.actionUnit('AU1', 'L', 2),
)
check(
  968,
  () => eq(facial.expression(layer, 0.5), { open: 0.25 }),
  () => eq(facial.expression(layer, 0), { open: 0 }),
  () => facial.expression(layer, 1.1),
)
check(
  969,
  () => eq(facial.emotion({ joy: layer }, { joy: 0.5 }), { open: 0.25 }),
  () => eq(facial.emotion({}, {}), {}),
  () => facial.emotion({}, { missing: 1 }),
)
check(
  970,
  () => eq(facial.viseme('open', 0.5), layer),
  () => eq(facial.viseme('open', 0), { open: 0 }),
  () => facial.viseme('', 0.5),
)
check(
  971,
  () => eq(facial.phonemeMap('ko', { a: 'open' }), mapping),
  () => eq(facial.phonemeMap('ko', {}).table, {}),
  () => facial.phonemeMap('', {}),
)
check(
  972,
  () => eq(facial.lipSync(cues, mapping, { language: 'ko', seconds: 0.5 }), { open: 0.4 }),
  () => eq(facial.lipSync(cues, mapping, { language: 'ko', seconds: 1 }), {}),
  () => facial.lipSync(cues, mapping, { language: 'en', seconds: 0.5 }),
)
check(
  973,
  () => eq(facial.jaw(hinge, 0.5).locals.jaw.rotation, quat.fromAxisAngle(X, 0.5)),
  () => eq(facial.jaw(hinge, 0).locals.jaw.rotation, quat.identity()),
  () => facial.jaw(hinge, -1),
)
check(
  974,
  () => assert.ok(Math.abs(quat.angle(facial.gaze(Y, eyes).L, quat.identity()) - 1) < 1e-10),
  () => eq(facial.gaze(X, eyes).L, quat.identity()),
  () => facial.gaze(O, eyes),
)
check(
  975,
  () => eq(facial.blink(0, { time: 0.25, duration: 0.5, period: 1 })['blink.L'], 1),
  () => eq(facial.blink(0, { time: 0.5, duration: 0.5, period: 1 })['blink.L'], 0),
  () => facial.blink(0, { time: 0.5, duration: 1, period: 1 }),
)
check(
  976,
  () => eq(facial.saccade({ L: 1 }, limits), { L: 0.5 }),
  () => eq(facial.saccade({ L: 1 }, { ...limits, elapsed: 0.25 }), { L: 0 }),
  () => facial.saccade({ L: 1 }, { ...limits, speed: -1 }),
)
check(
  977,
  () => eq(facial.pupil(10, curve.constant(0.25)), 0.25),
  () => eq(facial.pupil(0, curve.constant(0)), 0),
  () => facial.pupil(0, curve.constant(2)),
)
check(
  978,
  () => eq(facial.asymmetry({ open: 0.25 }, layer), { open: 0.75 }),
  () => eq(facial.asymmetry({ open: -0.5 }, layer), { open: 0 }),
  () => facial.asymmetry({ open: 0.6 }, layer),
)
check(
  979,
  () => eq(facial.blend([1], [layer], [{ open: 0.8 }]).values, { open: 0.4 }),
  () =>
    eq(facial.blend([1, 1], [{ open: 1 }, { open: 1 }], [layer, { open: 1 }]).saturation, { open: 0.5 }),
  () => facial.blend([], [], [layer]),
)
check(
  980,
  () => eq(facial.corrective(['open'], [lip], frame).coefficients, [0.5]),
  () => eq(facial.corrective(['open'], [], frame).coefficients, []),
  () => facial.corrective(['open'], [lip, lip], frame),
)
check(
  981,
  () => eq(facial.retarget({ open: 'jaw' }, frame).value.values, { jaw: 0.5 }),
  () => eq(facial.retarget({}, frame).lost, ['open']),
  () => facial.retarget({ L: 'same', R: 'same' }, frame),
)
const root = strand.root(0, X, g, 'r')
const guide = strand.guide(root, [O, Y], 0.02)
const groom = strand.define([root], [guide])
const state = { tick: 0, guides: [guide], velocities: { r: [O, O] } }
const method = { tick: 1, dt: 0.01, damping: 0.1 }
const obstacle = { center: [0.05, 1, 0], radius: 0.1 }
check(
  987,
  () => eq(strand.define([root], [guide]).curves, [guide]),
  () => eq(strand.define([], []).curves, []),
  () => strand.define([root], []),
)
check(
  988,
  () => eq(strand.root(0, [0.5, 0.5, 0], g).face, '0'),
  () => eq(strand.root(0, X, g).bary, X),
  () => strand.root(0, [1, 1, 0], g),
)
check(
  989,
  () => eq(strand.guide(root, [O, Y, X]).knots.length, 3),
  () => eq(strand.guide(root, [O, Y]).knots.length, 2),
  () => strand.guide(root, [O, O]),
)
check(
  990,
  () => eq(strand.interpolate([guide], [{ root, weights: { r: 1 } }], 1).curves[0].knots, [O, Y]),
  () => eq(strand.interpolate([guide], [], 0).curves, []),
  () => strand.interpolate([guide], [{ root, weights: { missing: 1 } }], 1),
)
check(
  991,
  () => eq(strand.length(2, groom).curves[0].knots[1], [0, 2, 0]),
  () => eq(strand.length(0.001, groom).curves[0].knots[1], [0, 0.001, 0]),
  () => strand.length(0, groom),
)
check(
  992,
  () => eq(strand.width(0.2, groom).curves[0].width, 0.2),
  () => eq(strand.width(0.0001, groom).curves[0].width, 0.0001),
  () => strand.width(0, groom),
)
check(
  993,
  () => eq(strand.clump({ r: 'r' }, 0.5, groom).curves, [guide]),
  () => eq(strand.clump({ r: 'r' }, 0, groom).curves, [guide]),
  () => strand.clump({ r: 'x' }, 0.5, groom),
)
check(
  994,
  () => eq(strand.curl(2, 0.25, groom).curves[0].knots[1][0], -0.5),
  () => eq(strand.curl(1, 0, groom).curves[0].knots, [O, Y]),
  () => strand.curl(0, 0.25, groom),
)
check(
  995,
  () => eq(strand.frizz(4, 0.1, groom), strand.frizz(4, 0.1, groom)),
  () => eq(strand.frizz(1, 0, groom).curves, [guide]),
  () => strand.frizz(0.1, 0.5, groom),
)
check(
  996,
  () => eq(strand.comb({ r: X }, { r: 1 }, groom).curves[0].knots[1], X),
  () => eq(strand.comb({ r: Z }, { r: 0 }, groom).curves[0].knots[1], Y),
  () => strand.comb({ r: Y }, { r: 1 }, groom),
)
check(
  997,
  () => eq(strand.trim(0.5, groom).value.curves[0].knots[1], [0, 0.5, 0]),
  () => eq(strand.trim(1, groom).removed, [0]),
  () => strand.trim(-1, groom),
)
check(
  998,
  () => eq(strand.bind([root], g).r.position, O),
  () => eq(strand.bind([], g), {}),
  () => strand.bind([root], geometry.create({ ...g, topology: 2 })),
)
check(
  999,
  () => assert.ok(strand.simulate(state, X, method).guides[0].knots[1][0] > 0),
  () => eq(strand.simulate(state, O, method).guides[0].knots, [O, Y]),
  () => strand.simulate(state, X, { ...method, tick: 2 }),
)
check(
  1000,
  () => assert.ok(strand.collide([obstacle], [guide])[0].depth > 0),
  () => eq(strand.collide([], [guide]), []),
  () => strand.collide([{ ...obstacle, radius: 0 }], [guide]),
)
check(
  1001,
  () => eq(strand.lod(1, { r: 1 }, groom).roots, [root]),
  () => eq(strand.lod(0, {}, groom).roots, []),
  () => strand.lod(0, {}, groom, ['r']),
)
