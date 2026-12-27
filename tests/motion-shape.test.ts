import assert from 'node:assert/strict'
import test from 'node:test'
import { geometry, type Geometry } from 'everlight-engine/geometry'
import { weight, mask } from 'everlight-engine/weights'
import { transform, quat } from 'everlight-engine/spatial'
import { modeling } from 'everlight-engine/modeling'
import { skin, deform as skinned } from '@everlight/skinning'
import { deform, morph } from '@everlight/deformation'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.ts'
import { value } from './support/operation.ts'

function close(a: readonly number[], b: readonly number[]) {
  assert.equal(a.length, b.length)
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-10, JSON.stringify({ a, b })))
}
const I = transform.identity()
const rotation = (degrees: number) =>
  transform.rotation(quat.fromAxisAngle([0, 0, 1], (Math.PI * degrees) / 180))
const one = geometry.create({ key: 'single', positions: [[1, 0, 0]], pointKeys: ['A'] })
const row = (jointKey: string, weight: number, vertexKey = 'A') => ({ vertexKey, jointKey, weight })
const joints = ['root', 'tip']
const rows = [row('root', 0.5), row('tip', 0.5)]
const binding = skin.bind(one, joints, rows)
const globals = { root: I, tip: rotation(90) }

test('C | no automatic truncation, palette order independent of key order, bind basis once', () => {
  const names = ['j4', 'j2', 'j0', 'j3', 'j1']
  const input = names.map((k) => row(k, 0.2))
  const bindPose = Object.fromEntries(names.map((k) => [k, transform.translation([1, 0, 0])]))
  const inv = skin.inverseBind(bindPose, transform.translation([10, 0, 0]), names)
  const b = skin.bind(one, names, input, { inverseBind: inv })
  const g = skinned.skin(b, { ...bindPose, j4: transform.translation([1, 1, 0]) }, one)
  assert.deepEqual(b.table.offsets, [0, 5])
  close(g.positions[0], [11, 0.2, 0])
  assert.throws(() => skinned.skin(b, bindPose, g), /animation.stage/)
  assert.throws(() => skin.bind(one, joints, [], {}), /skin.sum/)
  for (const invalid of [
    [row('root', 0.5), row('root', 0.5)],
    [row('root', 1), row('missing', 0)],
    [row('root', 0.2), row('tip', 0.2)],
    [row('root', 1, 'extra')],
    [row('root', NaN)],
    [row('root', -1)],
  ]) {
    assert.equal(skin.weights.validate(one, joints, invalid).ok, false)
    assert.throws(() => skin.bind(one, joints, invalid))
  }
  assert.equal(skin.weights.validate(one, joints, [row('tip', 1 + 5e-7)]).ok, true)
  assert.throws(() => skin.bind(one, joints, [row('tip', 1 + 2e-6)]))
})

test('C/K | inverse transpose, tangent orthogonalization, reflection, singular blend', () => {
  const g = geometry.create({
    key: 'tri',
    positions: [
      [0, 0, 0],
      [1, -1, 0],
      [0, 0, 1],
    ],
    corners: [0, 1, 2],
    normals: Array(3).fill([1, 1, 0]),
    tangents: Array(3).fill([1, -1, 0, 1]),
  })
  const b = skin.bind(
    g,
    ['root'],
    g.pointKeys.map((k) => row('root', 1, k)),
  )
  const stretched = skin.apply(b, { root: transform.scale([2, 1, 1]) }, 'lbs', g)
  const s = 1 / Math.sqrt(5)
  close(stretched.normals![0], [s, 2 * s, 0])
  close(stretched.tangents![0], [2 * s, -s, 0, 1])
  const mirror = deform.scale([0, 0, 0], [-1, 1, 1], stretched)
  assert.equal(mirror.tangents![0][3], -1)
  assert.equal(mirror.winding[0], -1)
  assert.throws(
    () => skin.apply(binding, { root: I, tip: rotation(180) }, 'lbs', one),
    /animation.singular/,
  )
  assert.throws(() => skin.apply(b, { root: transform.scale([2, 1, 1]) }, 'dqs', g), /spatial.nonRigid/)
  assert.deepEqual(
    skin.apply(b, { root: transform.scale([2, 1, 1]) }, 'auto', g).positions,
    stretched.positions,
  )
})
test('K | DQS hemisphere alignment and translation, LBS and hybrid on one bind source', () => {
  const lbs = skin.apply(binding, globals, 'lbs', one)
  const dqs = skin.apply(binding, globals, 'dqs', one)
  close(lbs.positions[0], [0.5, 0.5, 0])
  close(dqs.positions[0], [Math.SQRT1_2, Math.SQRT1_2, 0])
  const h = (0.5 + Math.SQRT1_2) / 2
  close(skin.apply(binding, globals, { hybrid: [0.5] }, one).positions[0], [h, h, 0])
  const translated = transform.compose(transform.translation([2, 3, 4]), rotation(90))
  close(skin.apply(binding, { root: translated, tip: translated }, 'dqs', one).positions[0], [2, 4, 4])
  close(
    skin.apply(binding, { root: rotation(179), tip: rotation(-179) }, 'dqs', one).positions[0],
    [-1, 0, 0],
  )
})
test('K | locked scores and hierarchy masks', () => {
  assert.deepEqual(weight.normalize([['A', 'B', 'C']], ['A'], { A: 0.25, B: 2, C: 1 }), {
    A: 0.25,
    B: 0.5,
    C: 0.25,
  })
  assert.throws(() => weight.normalize([['A', 'B']], ['A', 'B'], { A: 0.8, B: 0.3 }))
  assert.throws(() => weight.normalize([['A', 'B']], ['A'], { A: 0.5, B: 0 }))
  assert.deepEqual(weight.normalize([['A', 'B']], ['A'], { A: 1, B: 0 }), { A: 1, B: 0 })
  const draft = skin.weights.define(one, ['r', 'b', 'c'], [row('r', 0.25), row('b', 2), row('c', 1)])
  assert.deepEqual(
    skin.weights.normalize([row('r', 0)], draft).map((r) => r.weight),
    [0.25, 0.5, 0.25],
  )
  assert.deepEqual(
    mask.fromHierarchy('tip', {
      joints: [
        { key: 'root', parent: null },
        { key: 'end', parent: 'tip' },
        { key: 'tip', parent: 'root' },
      ],
    }),
    { root: 0, tip: 1, end: 1 },
  )
})
test('C/K | morph before skin and explicit stage for corrections', () => {
  const smile = morph.target('smile', one, { positions: [[0.2, 0, 0]] })
  const shape = deform.morph([smile], [0.5], one)
  const b = skin.bind(one, ['tip'], [row('tip', 1)])
  const turn = skin.apply(b, globals, 'lbs', shape)
  close(turn.positions[0], [0, 1.1, 0])
  assert.throws(() => deform.morph([smile], [1], turn), /animation.stage/)
  assert.throws(
    () => deform.corrective([morph.corrective('x', smile)], { x: 1 }, turn),
    /animation.stage/,
  )
  assert.throws(
    () => deform.morph([smile], [1], geometry.create({ ...one, revision: 7 })),
    /animation.geometry/,
  )
  assert.deepEqual(one.positions, [[1, 0, 0]])
})
const source = modeling.source('plant', [
  {
    key: 'stem',
    origin: 'A',
    edge: 'D',
    width: 0.5,
    sections: [
      { key: 'base', length: 1, end: 'B', edge: 'E' },
      { key: 'top', length: 1, end: 'C', edge: 'F' },
    ],
  },
])
const edited = modeling.sculpt(source, { vertex: 'B', radius: 0.25, offset: [0, 0, 0.125] }, 2)
const plant = modeling.evaluate(edited)
function rig(g: Geometry) {
  return skin.bind(g, joints, skin.weights.fromSegments(plant.u, 'root', 'tip', g))
}
test('D | sculpted source strip, UV seam, final AABB, barycentric picking, reversible recipes', () => {
  assert.deepEqual(plant.changed, ['B'])
  const g = plant.geometry,
    b = rig(g)
  const output = skin.apply(b, globals, 'lbs', g)
  close(output.bounds.min, [-0.5, 0, 0])
  close(output.bounds.max, [0.5, 2, 0.125])
  for (const i of [1, 6, 9]) {
    const j = output.corners[i]
    assert.equal(output.pointKeys[j], 'B')
    close(output.positions[j], [0.5, 0.5, 0.125])
    assert.deepEqual(output.uv![i], [i === 1 ? 1 : 0, 0])
  }
  const ref = geometry.anchor(2, [1 / 3, 1 / 3, 1 / 3], 0, g)
  const f = geometry.follow(ref, output)
  close(f.position, [0, 1.5, 1 / 24])
  const hit = geometry.raycast([0, 1.5, 1], [0, 0, -1], output)!
  assert.deepEqual(hit.pointKeys, ['B', 'C', 'F'])
  assert.equal(hit.face, ref.face)
  for (const format of ['json', 'yaml'] as const) {
    const doc = value(declarationWriter(format)(edited))
    const other = value(declarationSource(doc, format).read()) as typeof edited
    assert.deepEqual(modeling.evaluate(other), plant)
  }
  assert.deepEqual(modeling.evaluate(source).changed, [])
  assert.deepEqual(modeling.evaluate(edited), plant)
  const second = skin.apply(b, { root: I, tip: I }, 'lbs', g)
  assert.deepEqual(second.positions, g.positions)
  assert.notDeepEqual(second.positions, output.positions)
})
test('Q | branch, undo, missing parents and transfer of weights and morphs', () => {
  const leaf = modeling.branch(
    edited,
    {
      key: 'leaf',
      width: 0.25,
      origin: 'B',
      edge: 'L',
      sections: [{ key: 'tip', length: 0.4, end: 'P', edge: 'Q' }],
    },
    3,
    2,
  )
  const grown = modeling.evaluate(leaf)
  assert.throws(() => geometry.correspond(plant.geometry, grown.geometry, {}), /parentSum/)
  assert.deepEqual(modeling.evaluate(edited), plant)
  const g = plant.geometry
  const next = geometry.create({
    key: 'plant',
    positions: [[0.25, 0, 0]],
    pointKeys: ['new'],
    revision: 3,
    topology: 2,
  })
  const map = geometry.correspond(g, next, {
    new: [
      { key: 'A', factor: 0.75 },
      { key: 'B', factor: 0.25 },
    ],
  })
  const b = skin.transfer(map, next, rig(g)).value
  assert.deepEqual(
    b.rows.map((r) => r.weight),
    [0.875, 0.125],
  )
  const t = morph.target('x', g, { positions: g.positions })
  close(morph.transfer(map, t).value.deltas.positions![0], [0.25, 0, 0.03125])
  assert.throws(() => geometry.correspond(g, next, { new: [{ key: 'A', factor: 0.75 }] }))
  assert.throws(() => geometry.follow(geometry.anchor(0, [1, 0, 0], 0, g), grown.geometry))
})

test('U | fixed residual model is scoped to its source and may be applied only once', () => {
  const model = { revision: 'r1', geometry: one, features: ['h'], weights: [[0], [0], [0.01]] }
  const features = { modelRevision: 'r1', values: { h: 1 } }
  const residual = deform.predictResidual(features, model, one)
  const fixes = [morph.corrective('enabled', residual)]
  const corrected = deform.corrective(fixes, { enabled: 1 }, one)
  assert.deepEqual(corrected.positions, [[1, 0, 0.01]])
  assert.throws(() => deform.corrective(fixes, { enabled: 1 }, corrected), /doubleCorrection/)
  assert.throws(
    () => deform.predictResidual(features, model, geometry.create({ ...one, key: 'another' })),
    /animation.geometry/,
  )
  assert.throws(
    () => deform.predictResidual({ ...features, modelRevision: 'r2' }, model, one),
    /modelRevision/,
  )
  assert.throws(() => deform.predictResidual({ ...features, values: {} }, model, one), /dimension/)
  assert.throws(() => deform.predictResidual({ ...features, values: { h: Infinity } }, model, one))
})
test('K | seed propagation respects separate islands and empty voxels', () => {
  const mesh = geometry.create({
    key: 'islands',
    pointKeys: ['a', 'b', 'c', 'd'],
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [3, 0, 0],
    ],
    corners: [0, 1, 2],
  })
  const seeds = [
    { vertexKey: 'a', jointKey: 'root' },
    { vertexKey: 'b', jointKey: 'tip' },
  ]
  const heat = skin.weights.heat(mesh, seeds, { passes: 10, tolerance: 1e-10 })
  assert.equal(heat.converged, true)
  assert.deepEqual(heat.unassigned, ['d'])
  assert.deepEqual(skin.weights.geodesic(mesh, seeds).unassigned, ['d'])
  assert.deepEqual(
    skin.weights.voxel(
      {
        origin: [0, 0, 0],
        size: [4, 2, 1],
        spacing: 1,
        occupied: [true, true, false, true, true, false, false, false],
      },
      [{ position: [0, 0, 0], jointKey: 'root' }],
      mesh,
    ).unassigned,
    ['d'],
  )
  const nearest = skin.weights.nearest('euclidean', mesh, [
    { position: [1, 0, 0], jointKey: 'z' },
    { position: [-1, 0, 0], jointKey: 'a' },
  ])
  assert.equal(nearest.rows[0].jointKey, 'a')
  assert.deepEqual(
    skin.weights.envelope({ root: 0.5 }, [{ jointKey: 'root', a: [0, 0, 0], b: [1, 0, 0] }], mesh)
      .unassigned,
    ['c', 'd'],
  )
})

test('K | cage, lattice, wrapping and volume conservation use explicit coordinates', () => {
  const box = geometry.create({
    key: 'tetra',
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
  })
  const moved = deform.translate([0, 2, 0], box)
  const point = geometry.create({ key: 'inside', positions: [[0.25, 0.25, 0.25]] })
  const caged = deform.cage({ rest: box, current: moved }, [[0.25, 0.25, 0.25, 0.25]], point)
  close(caged.positions[0], [0.25, 2.25, 0.25])
  assert.throws(
    () => deform.cage({ rest: box, current: moved }, [[0.25, 0.25, 0.25, 0.24]], point),
    /deform.coordinates/,
  )
  const restored = deform.preserveVolume('all', 1 / 6, deform.scale([0, 0, 0], [2, 2, 2], box))
  assert.ok(Math.abs(restored.volumeResidual) < 1e-10)
  const grid = {
    origin: [0, 0, 0],
    step: [1, 1, 1],
    size: [2, 2, 2] as const,
    offsets: Array.from({ length: 8 }, (_, i) => [0, i % 2, 0]),
  }
  close(deform.lattice(grid, 'trilinear', point).positions[0], [0.25, 0.5, 0.25])
  assert.throws(() => deform.lattice(grid, 'trilinear', moved), /deform.outside/)
  close(
    deform.wrap(
      moved,
      { rest: box, geometry: point, anchors: [geometry.anchor(0, [1, 0, 0], 0, box)] },
      point,
    ).positions[0],
    [0.25, 2.25, 0.25],
  )
  close(deform.shrinkwrap(box, 0.05, one).positions[0], [1, 0, -0.05])
  close(
    deform.spline(
      [
        [0, 0, 0],
        [0, 1, 0],
      ],
      [1, 0, 0],
      one,
    ).positions[0],
    [0, 1, 0],
  )
  const graph = { '0': ['1', '2'], '1': ['2', '3'], '2': ['3', '0'], '3': ['0', '1'] }
  const mush = deform.deltaMush(box, graph, 1, moved)
  mush.positions.forEach((v, i) => close(v, moved.positions[i]))
})
