import assert from 'node:assert/strict'
import { check } from './check.js'
import { geometry } from 'everlight-engine/geometry'
import { weight, mask } from 'everlight-engine/weights'
import { skin, deform } from '@everlight/skinning'
import { quat, transform } from 'everlight-engine/spatial'

const eq: typeof assert.deepEqual = assert.deepEqual
const names = ['a', 'b'],
  scores = { a: 0.25, b: 0.75 },
  neighbors = { a: ['b'], b: ['a'] }
const skeleton = {
  joints: [
    { key: 'a', parent: null },
    { key: 'b', parent: 'a' },
  ],
}
const g = geometry.create({
  key: 'line',
  pointKeys: names,
  positions: [
    [0, 0, 0],
    [1, 0, 0],
  ],
})
const point = geometry.create({ key: 'single', pointKeys: ['v'], positions: [[1, 0, 0]] })
const map = geometry.correspond(g, point, {
  v: [
    { key: 'a', factor: 0.5 },
    { key: 'b', factor: 0.5 },
  ],
})
const identity = geometry.correspond(g, g, {})
check(
  193,
  () => eq(weight.constant(names, 0.5), { a: 0.5, b: 0.5 }),
  () => eq(weight.constant(names, 0).a, 0),
  () => weight.constant(names, 2),
)
check(
  194,
  () => eq(weight.fromAttribute(scores, names), scores),
  () => eq(weight.fromAttribute({}, []), {}),
  () => weight.fromAttribute(scores, ['a']),
)
check(
  195,
  () => eq(weight.fromDistance([0, 0, 0], 2, { p: [1, 0, 0] }).p, 0.5),
  () => eq(weight.fromDistance([0, 0, 0], 1, { p: [1, 0, 0] }).p, 0),
  () => weight.fromDistance([0, 0, 0], 0, {}),
)
check(
  196,
  () => eq(weight.fromField(scores, ['b']), { b: 0.75 }),
  () => eq(weight.fromField({ a: 0 }, ['a']).a, 0),
  () => weight.fromField(scores, ['c']),
)
check(
  197,
  () => eq(weight.normalize([names], [], { a: 1, b: 3 }), scores),
  () => eq(weight.normalize([names], ['a'], { a: 1, b: 3 }), { a: 1, b: 0 }),
  () => weight.normalize([names], [], { a: 0, b: 0 }),
)
check(
  198,
  () => eq(weight.clamp(0.4, 0.6, scores), { a: 0.4, b: 0.6 }),
  () => eq(weight.clamp(0.5, 0.5, scores).b, 0.5),
  () => weight.clamp(1, 0, scores),
)
check(
  199,
  () => eq(weight.smooth(neighbors, 1, scores), { a: 0.5, b: 0.5 }),
  () => eq(weight.smooth(neighbors, 0, scores), scores),
  () => weight.smooth(neighbors, -1, scores),
)
check(
  200,
  () => eq(weight.threshold(0.5, scores), ['b']),
  () => eq(weight.threshold(0.25, scores), names),
  () => weight.threshold(2, scores),
)
check(
  201,
  () => eq(weight.prune(0.5, scores), { a: 0, b: 0.75 }),
  () => eq(weight.prune(0.25, scores), scores),
  () => weight.prune(-1, scores),
)
check(
  202,
  () => eq(weight.remap(1, [], scores).mass, 0.25),
  () => eq(weight.remap(1, ['a'], scores).lost, ['b']),
  () => weight.remap(1, names, scores),
)
check(
  203,
  () => eq(weight.transfer(map, scores).value, { v: 0.5 }),
  () => eq(weight.transfer(identity, scores).value, scores),
  () => weight.transfer(map, { a: 1 }),
)
check(
  204,
  () => eq(mask.fromSelection(['b'], names), { a: 0, b: 1 }),
  () => eq(mask.fromSelection([], names), { a: 0, b: 0 }),
  () => mask.fromSelection(['c'], names),
)
check(
  205,
  () => eq(mask.fromHierarchy('a', skeleton), { a: 1, b: 1 }),
  () => eq(mask.fromHierarchy('b', skeleton), { a: 0, b: 1 }),
  () => mask.fromHierarchy('z', skeleton),
)
check(
  206,
  () => eq(mask.invert(names, scores), { a: 0.75, b: 0.25 }),
  () => eq(mask.invert(['a'], { a: 1 }), { a: 0 }),
  () => mask.invert([], scores),
)
check(
  207,
  () => eq(mask.feather(1, neighbors, scores).a, 0.5),
  () => eq(mask.feather(0, neighbors, scores), scores),
  () => mask.feather(-1, neighbors, scores),
)
check(
  208,
  () => eq(mask.combine('max', scores, { a: 1, b: 0 }), { a: 1, b: 0.75 }),
  () => eq(mask.combine('difference', scores, scores), { a: 0, b: 0 }),
  () => mask.combine('min', scores, { a: 1 }),
)

const row = (jointKey: string, weight: number, vertexKey = 'v') => ({ jointKey, weight, vertexKey })
const rows = [row('a', 0.25), row('b', 0.75)],
  one = [row('a', 1)]
const draft = skin.weights.define(point, names, rows)
const bound = skin.bind(point, names, rows),
  single = skin.bind(point, ['a'], one)
const pair = [row('a', 1, 'a'), row('b', 1, 'b')]
const dual = skin.weights.define(g, names, pair)
const seeds = [{ vertexKey: 'a', jointKey: 'r' }]
const source = [{ position: [0, 0, 0], jointKey: 'r' }]
const segments = [{ jointKey: 'r', a: [0, 0, 0], b: [1, 0, 0] }]
const grid = { origin: [0, 0, 0], size: [2, 1, 1] as const, spacing: 1, occupied: [true, true] }
const I = transform.identity(),
  R = transform.rotation(quat.fromAxisAngle([0, 0, 1], Math.PI / 2))
const globals = { a: I, b: R }
const lbs = skin.linearBlend([I, R], bound, point),
  dqs = skin.dualQuaternion([I, R], bound, point)
const fix = {
  driver: 'drive',
  target: { key: 'fix', geometry: point, deltas: { positions: [[0, 1, 0]] } },
}
check(
  524,
  () => eq(skin.weights.define(point, names, rows).rows, rows),
  () => eq(skin.weights.define(point, names, []).rows, []),
  () => skin.weights.define(point, names, [row('z', 0)]),
)
check(
  525,
  () => eq(skin.weights.assign('v', one, draft).rows, one),
  () => eq(skin.weights.assign('v', rows, draft).rows, rows),
  () => skin.weights.assign('v', [], draft),
)
check(
  526,
  () => eq(skin.weights.nearest('euclidean', g, source).rows.length, 2),
  () => eq(skin.weights.nearest('euclidean', g, []).unassigned, names),
  () => skin.weights.nearest('euclidean', g, [{ jointKey: 'r', position: [NaN, 0, 0] }]),
)
check(
  527,
  () => eq(skin.weights.envelope({ r: 1 }, segments, g).rows.length, 2),
  () => eq(skin.weights.envelope({}, [], g).unassigned, names),
  () => skin.weights.envelope({ r: 0 }, segments, g),
)
check(
  528,
  () => eq(skin.weights.heat(g, seeds, { passes: 2, tolerance: 0 }).unassigned, ['b']),
  () => eq(skin.weights.heat(g, [], { passes: 1, tolerance: 0 }).unassigned, names),
  () => skin.weights.heat(g, seeds, { passes: 0, tolerance: 0 }),
)
check(
  529,
  () => eq(skin.weights.geodesic(g, seeds).rows[0].weight, 1),
  () => eq(skin.weights.geodesic(g, []).unassigned, names),
  () => skin.weights.geodesic(g, [...seeds, ...seeds]),
)
check(
  530,
  () => eq(skin.weights.voxel(grid, source, g).rows[1].weight, 0.5),
  () => eq(skin.weights.voxel({ ...grid, occupied: [true, false] }, source, g).unassigned, ['b']),
  () => skin.weights.voxel({ ...grid, spacing: 0 }, source, g),
)
check(
  531,
  () => eq(skin.weights.normalize([], draft), rows),
  () =>
    eq(
      skin.weights.normalize(rows, draft).map((r) => r.weight),
      [0.25, 0.75],
    ),
  () => skin.weights.normalize([], skin.weights.define(point, names, [row('a', 0)])),
)
check(
  532,
  () =>
    eq(
      skin.weights.smooth(neighbors, 1, dual).rows.map((r) => r.weight),
      [0.5, 0.5, 0.5, 0.5],
    ),
  () => eq(skin.weights.smooth(neighbors, 0, dual).rows.filter((r) => r.weight > 0).length, 2),
  () => skin.weights.smooth(neighbors, -1, dual),
)
check(
  533,
  () => eq(skin.weights.prune(1, draft).mass, 0.25),
  () => eq(skin.weights.prune(2, draft).lost, []),
  () => skin.weights.prune(0, draft),
)
check(
  534,
  () => eq(skin.weights.mirror({ v: 'v' }, { a: 'b', b: 'a' }, draft).rows[0].jointKey, 'b'),
  () => eq(skin.weights.mirror({ v: 'v' }, { a: 'a', b: 'b' }, draft).rows, rows),
  () => skin.weights.mirror({ v: 'v' }, { a: 'a', b: 'a' }, draft),
)
check(
  535,
  () =>
    eq(
      skin.weights.transfer(map, dual).value.rows.map((r) => r.weight),
      [0.5, 0.5],
    ),
  () => eq(skin.weights.transfer(identity, dual).value.rows, pair),
  () => skin.weights.transfer(map, draft),
)
check(
  536,
  () => eq(skin.weights.remap({ a: 'x', b: 'x' }, draft).value.rows[0].weight, 1),
  () => eq(skin.weights.remap({ a: 'a', b: 'b' }, draft).lost, []),
  () => skin.weights.remap({ a: 'x' }, draft),
)
check(
  537,
  () => eq(skin.weights.lock([rows[0]], draft).rows[0].locked, true),
  () => eq(skin.weights.lock([], draft).rows, rows),
  () => skin.weights.lock([row('z', 1)], draft),
)
check(
  538,
  () => eq(skin.weights.validate(point, names, rows).ok, true),
  () => eq(skin.weights.validate(point, names, [row('a', 1 + 5e-7)]).ok, true),
  { reject: () => eq(skin.weights.validate(point, names, [row('a', 1 + 2e-6)]).ok, false) },
)
check(
  552,
  () => eq(skin.bind(point, names, rows).table.values, [0.25, 0.75]),
  () => eq(skin.bind(point, names, [...one, row('b', 0)]).table.values, [1]),
  () => skin.bind(point, names, [row('a', 0.2)]),
)
check(
  553,
  () => eq(skin.rebind({ rows: one }, bound).value.revision, 2),
  () => eq(skin.rebind({}, bound).value.rows, rows),
  () => skin.rebind({ revision: bound.revision }, bound),
)
check(
  554,
  () => eq(skin.unbind(bound).geometry, point),
  () => eq(skin.unbind(single).lost, one),
  { total: 'All validated bindings retain their original geometry and influence rows.' },
)
check(
  555,
  () => eq(skin.inverseBind({ a: transform.translation([1, 0, 0]) })[0][12], -1),
  () => eq(skin.inverseBind({ a: I })[0][15], 1),
  () => skin.inverseBind({ a: transform.scale([0, 1, 1]) }),
)
check(
  556,
  () => eq(skin.palette(bound, globals), [I, R]),
  () => eq(skin.palette(single, globals), [I]),
  () => skin.palette(bound, { a: I }),
)
check(
  557,
  () => eq(skin.linearBlend([I, R], bound, point).positions[0][1], 0.75),
  () => eq(skin.linearBlend([I], single, point).positions, point.positions),
  () => skin.linearBlend([I], bound, point),
)
check(
  558,
  () =>
    assert.ok(
      Math.abs(Math.hypot(...skin.dualQuaternion([I, R], bound, point).positions[0]) - 1) < 1e-10,
    ),
  () => eq(skin.dualQuaternion([I], single, point).positions, point.positions),
  () => skin.dualQuaternion([transform.scale([1, 2, 1])], single, point),
)
check(
  559,
  () => eq(skin.hybrid([0.5], lbs, dqs).positions[0][1], (0.75 + dqs.positions[0][1]) / 2),
  () => eq(skin.hybrid([0], lbs, dqs).positions, lbs.positions),
  () => skin.hybrid([2], lbs, dqs),
)
check(
  560,
  () => eq(skin.corrective({ drive: 1 }, fix, point).positions, [[1, 1, 0]]),
  () => eq(skin.corrective({ drive: 0 }, fix, point).positions, point.positions),
  () => skin.corrective({}, fix, point),
)
const pairBinding = skin.bind(g, names, pair)
check(
  561,
  () => eq(skin.transfer(map, point, pairBinding).value.rows.length, 2),
  () => eq(skin.transfer(identity, g, pairBinding).value.rows, pair),
  () => skin.transfer(map, g, pairBinding),
)
check(
  562,
  () => eq(skin.bounds(g).max, [1, 0, 0]),
  () => eq(skin.bounds(point).min, point.positions[0]),
  () => skin.bounds({ positions: [] }),
)
check(
  563,
  () => eq(deform.skin(bound, globals, 'dqs', point).positions, dqs.positions),
  () => eq(deform.skin(bound, globals, point).positions, lbs.positions),
  () => deform.skin(bound, globals, lbs),
)
check(
  1038,
  () => {
    const out = skin.reduceInfluences(1, bound, [globals])
    eq(out.mass, 0.25)
    assert.ok(Math.abs(out.maxError! - Math.SQRT2 / 4) < 1e-10)
  },
  () => eq(skin.reduceInfluences(2, bound, [globals]).maxError, 0),
  () => skin.reduceInfluences(0, bound),
)
