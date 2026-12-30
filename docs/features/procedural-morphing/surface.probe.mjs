// PM04–05. These assertions describe the current public APIs, including their limits.
// Run from the repository root with node --import tsx docs/features/procedural-morphing/surface.probe.mjs
import assert from 'node:assert/strict'
import { deform, morph } from '@everlight/deformation'
import { geometry } from 'everlight-engine/geometry'
import * as operation from 'everlight-engine/operation'
import { transform } from 'everlight-engine/spatial'
import { weight } from 'everlight-engine/weights'

const reject = (code, action) => assert.throws(action, { code })
const near = (v, w) => assert.ok(Math.abs(v - w) < 1e-12, `${v} != ${w}`)
const zero = [0, 0, 0]
const rest = geometry.directions(
  geometry.create({
    key: 'strip',
    positions: [zero, [1, 0, 1], [1, 1, 1], [0, 1, 0]],
    pointKeys: ['a', 'b', 'c', 'd'],
    corners: [0, 1, 2, 0, 2, 3],
    faceKeys: ['left', 'right'],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 0],
      [3, 1],
      [2, 1],
    ],
    normals: Array(6).fill([0, 0, 1]),
    tangents: Array(6).fill([1, 0, 0, 1]),
  }),
)
const before = structuredClone(rest)
const replace = (patch) => geometry.create({ ...rest, ...patch })
const anchor = geometry.anchor('left', [1, 0, 0], 0, rest)
const tilt = deform.scale(zero, [2, 3, 1], rest)
const target = morph.target('tilt', rest, morph.delta(rest, tilt))
const apply = (g) => deform.morph([target], [1], g)
const reordered = replace({ corners: [1, 2, 0, 0, 2, 3] })
for (const g of [
  replace({ key: 'other' }),
  replace({ revision: 2 }),
  replace({ topology: 2 }),
  replace({ pointKeys: ['b', 'a', 'c', 'd'] }),
  replace({ faceKeys: ['right', 'left'] }),
  replace({ cornerKeys: [...rest.cornerKeys].reverse() }),
  reordered,
])
  reject('animation.geometry', () => apply(g))
reject('animation.stage', () => apply(replace({ space: 'camera' })))
const skeleton = geometry.transform(
  rest,
  rest.pointKeys.map(() => transform.identity()),
  'skeleton',
)
reject('animation.stage', () => morph.validate(skeleton, [target]))
reject('animation.stage', () => deform.morph([], [], skeleton))
reject('geometry.topology', () => geometry.follow(anchor, replace({ topology: 2 })))
// An anchor follows a face across source edits. Changing corner order without
// changing the topology token violates the producer's part of this contract.
assert.deepEqual(geometry.follow(anchor, replace({ revision: 2 })).position, zero)
assert.deepEqual(geometry.follow(anchor, reordered).position, [1, 0, 1])

// Sample counters are local to a branch. A reusable delta can legally be
// applied to a new sample, but it cannot recover that sample's procedural result.
const a = deform.translate([2, 0, 0], rest)
const b = deform.translate([1, 0, 0], rest)
const twice = (g) => deform.stretch(0, 2, g)
const shift = morph.target('double', a, morph.delta(a, twice(a)))
assert.equal(a.sample, b.sample)
assert.notEqual(a.sample, rest.sample)
const x = (g) => deform.morph([shift], [1], g).positions[0][0]
const replayX = [a, b, rest].map(x)
const proceduralX = [a, b, rest].map((g) => twice(g).positions[0][0])
assert.deepEqual(replayX, [4, 3, 2])
assert.deepEqual(proceduralX, [4, 2, 0])

// Grid metadata is checked when reading a field. A plain mask only sees point keys.
const frame = { space: rest.space, revision: 'v1', clock: 'walk' }
const at = {
  ...frame,
  at: 0,
  points: Object.fromEntries(rest.pointKeys.map((k, i) => [k, rest.positions[i]])),
}
const grid = {
  ...frame,
  unit: 'ratio',
  origin: zero,
  size: [2, 2, 2],
  step: [1, 1, 1],
  values: Array(8).fill(0.5),
}
for (const patch of [{ unit: 'm' }, { revision: 'v2' }, { clock: 'other' }, { space: 'view' }])
  reject('weight.field', () => weight.fromField({ ...grid, ...patch }, at))
reject('weight.domain', () => morph.mask({ a: 1 }, target))
const mask = weight.fromField(grid, at)
const local = morph.mask({ ...mask, b: 0, d: 0 }, target)
for (const i of [0, 3]) near(local.deltas.normals[i][0], target.deltas.normals[i][0] / 2)
for (const i of [1, 5]) near(local.deltas.normals[i][0], 0)
const halfway = deform.morph([local], [1], rest)
assert.deepEqual(halfway.positions[2], [1.5, 2, 1])
assert.deepEqual(halfway.positions[1], rest.positions[1])
assert.deepEqual(halfway.uv, rest.uv)
assert.notDeepEqual(halfway.uv[0], halfway.uv[3])
assert.equal(halfway.corners[0], halfway.corners[3])

// The source plane is z=x. After reflecting and scaling it is z=-x/2.
const mirrored = deform.scale(zero, [-2, 3, 1], rest)
near(mirrored.normals[0][0], 1 / Math.sqrt(5))
near(mirrored.normals[0][2], 2 / Math.sqrt(5))
near(mirrored.tangents[0][0], -2 / Math.sqrt(5))
assert.deepEqual(mirrored.bounds, { min: [-2, 0, 0], max: [0, 3, 1] })
assert.deepEqual(mirrored.winding, [-1, -1])
assert.equal(mirrored.tangents[0][3], -1)
reject('animation.singular', () => deform.scale(zero, [0, 3, 1], rest))
const capture = morph.target('mirror', rest, morph.delta(rest, mirrored))
const replay = deform.morph([capture], [1], rest)
assert.deepEqual(replay.positions, mirrored.positions)
assert.deepEqual(replay.winding, [1, 1])
assert.equal(replay.tangents[0][3], 1)
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)
for (const g of [mirrored, halfway, replay]) {
  g.normals.forEach((n, i) => {
    near(Math.hypot(...n), 1)
    near(Math.hypot(...g.tangents[i].slice(0, 3)), 1)
    near(dot(n, g.tangents[i]), 0)
  })
}
const facing = (g) => dot(geometry.follow(anchor, g).normal, g.normals[0])
near(facing(mirrored), 1)
near(facing(replay), -1)

// A position-only morph can publish a collapsed triangle before a consumer
// ever asks for its geometric normal. The modifier rebuilds directions eagerly.
const collapse = rest.positions.map(([x, y, z]) => [-x, -y, -z])
const flat = morph.target('collapse', rest, { positions: collapse })
const collapsed = deform.morph([flat], [1], rest)
assert.deepEqual(collapsed.bounds, { min: zero, max: zero })
reject('animation.direction', () => geometry.follow(anchor, collapsed))
const plan = operation.compile(operation.modifier.deform(rest, collapse))
assert.equal(plan.ok, true)
const result = operation.execute(plan.value, {})
assert.equal(result.ok, false)
assert.equal(result.error.code, 'animation.direction')
assert.deepEqual(rest, before)
console.log('PM04', {
  sample: [a.sample, b.sample, rest.sample],
  replayX,
  proceduralX,
})
console.log('PM05', { facing: [facing(mirrored), facing(replay)], collapsedModifier: result.error.code })
