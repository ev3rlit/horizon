import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { geometry, type Geometry } from '../packages/engine/src/geometry/index.js'
import { boxSolid, solidVolume } from '../packages/engine/src/modeling/topology.js'
import { validateSolid } from '../packages/engine/src/modeling/quality.js'
import {
  collection,
  modifier,
  compile,
  execute,
  geometry as shape,
  inputs,
  list,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { triangles } from '../packages/engine/src/operation/analysis-solid.js'
import { problem, value } from './support/operation.js'

const box = boxSolid('body', [2, 4, 2])
const body = geometry.create({
  key: 'body',
  positions: box.vertices,
  corners: box.faces.flatMap(({ vertices: [a, b, c, d] }) => [a, b, c, a, c, d]),
  uv: box.faces.flatMap(({ uv: [a, b, c, d] }) => [a, b, c, a, c, d]),
  faceKeys: box.faces.flatMap((_, f) => ['first' + f, 'second' + f]),
})
const panel = geometry.create({
  key: 'panel',
  positions: [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
  ],
  corners: [0, 1, 2, 0, 2, 3],
  uv: [
    [0, 0],
    [1, 0],
    [1, 1],
    [4, 0],
    [5, 1],
    [4, 1],
  ],
})
function result<T extends Geometry>(op: Operation<T>) {
  return execute(value(compile(op)), {})
}
function evaluate<T extends Geometry>(op: Operation<T>) {
  return value(result(op))
}
function fail(op: Operation<Geometry>, expected: string) {
  assert.equal(problem(result(op)).code, expected)
}
function volume(g: Geometry) {
  const solid = triangles(g)
  validateSolid(solid)
  return solidVolume(solid)
}
function near(x: number, y: number) {
  assert.ok(Math.abs(x - y) < 1e-9, x + ' != ' + y)
}

test('topology edits retain the material key through composition and merge validation', () => {
  const painted = shape.material(shape.box(2), 'paint')
  const edited = modifier.subdivide(modifier.fillet(painted, 0.1, 2), 2)
  for (const op of [
    modifier.bevel(painted, 0.1),
    modifier.inset(painted, 0, 0.1),
    modifier.extrude(painted, 0, 0.1),
    modifier.solidify(painted, 0.1),
    modifier.weld(painted),
    edited,
    modifier.twist(edited, 0.2),
    shape.merge([edited, painted]),
  ])
    assert.equal(evaluate(op).material, 'paint')
  fail(shape.merge([edited, shape.box(2)]), 'geometry.material')
})

test('planar cuts and rounded strips form watertight box edges with shared spherical corners', () => {
  const bevel = evaluate(modifier.bevel(body, 0.25))
  assert.deepEqual(bevel, evaluate(modifier.chamfer(body, 0.25)))
  assert.deepEqual(bevel, evaluate(modifier.fillet(body, 0.25, 1)))
  assert.equal(bevel.faceKeys.length, 44)
  const rounded = evaluate(modifier.fillet(body, 0.25, 4))
  assert.equal(rounded.faceKeys.length, 12 + 24 * 4 + 8 * 4 * 4)
  assert.ok(volume(bevel) < volume(rounded))
  assert.ok(volume(rounded) < volume(body))
  assert.ok(volume(rounded) < volume(evaluate(modifier.fillet(body, 0.25, 8))))
  assert.deepEqual(rounded.bounds, body.bounds)
  for (const [i, p] of rounded.positions.entries()) {
    const fromCore = p.map((x, j) => Math.sign(x) * Math.max(0, Math.abs(x) - (j === 1 ? 1.75 : 0.75)))
    near(Math.hypot(...fromCore), 0.25)
    const normal = rounded.normals![rounded.corners.indexOf(i)]
    normal.forEach((n, k) => near(n, fromCore[k] / 0.25))
  }
  fail(modifier.fillet(panel, 0.1), 'modifier.box')
  fail(modifier.bevel(body, 1.01), 'model.collapsedFace')
  fail(modifier.fillet(body, 0.1, 2.5), 'modifier.count')
})

test('inset and extrusion select a single convex triangle through the existing solid editor', () => {
  const inset = evaluate(modifier.inset(body, 'first0', 0.1))
  near(volume(inset), 16)
  assert.equal(inset.faceKeys.length, 18)
  const extruded = evaluate(modifier.extrude(body, 0, 0.2))
  near(volume(extruded), 16.8)
  near(extruded.bounds.max[0], 1.2)
  assert.deepEqual(extruded, evaluate(modifier.extrude(body, 'first0', 0.2)))
  assert.equal(extruded.uv!.length, extruded.corners.length)
  fail(modifier.inset(body, 'missing', 0.1), 'modifier.face')
  fail(modifier.extrude(body, 99, 0.5), 'modifier.face')
  fail(modifier.extrude(panel, 0, 1), 'model.openBoundary')
  fail(modifier.inset(body, 0, 3), 'model.collapsedFace')
})

test('solidify closes boundary loops and offsets the inner shell without bridging diagonals', () => {
  const sheet = evaluate(modifier.solidify(panel, 0.1))
  near(volume(sheet), 0.4)
  assert.equal(sheet.faceKeys.length, 12)
  assert.equal(sheet.uv!.length, 36)
  const shell = evaluate(modifier.solidify(body, Math.sqrt(3) * 0.25))
  near(volume(shell), 16 - 1.5 * 3.5 * 1.5)
  fail(modifier.solidify(body, 0), 'modifier.distance')
  fail(modifier.solidify(body, 2), 'modifier.fold')
})

test('subdivision preserves source corner UV seams and shares a midpoint across the internal edge', () => {
  const split = evaluate(modifier.subdivide(panel))
  assert.equal(split.positions.length, 9)
  assert.equal(split.faceKeys.length, 8)
  const shared = split.positions.findIndex(([x, y]) => x === 1 && y === 1)
  assert.notEqual(shared, -1)
  const u = split.corners.flatMap((id, i) => (id === shared ? [split.uv![i][0]] : []))
  assert.deepEqual([...new Set(u)], [0.5, 4.5])
  near(volume(evaluate(modifier.subdivide(body, 2))), 16)
  fail(modifier.subdivide(panel, 22), 'modifier.count')
  assert.deepEqual(panel.corners, [0, 1, 2, 0, 2, 3])
})

test('smoothing holds the sheet boundary, reducing a raised centre point each iteration', () => {
  const tent = geometry.create({
    key: 'roof',
    positions: [...panel.positions, [1, 1, 2]],
    corners: [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4],
  })
  const half = evaluate(modifier.smooth(tent))
  assert.deepEqual(half.positions.slice(0, 4), panel.positions)
  near(half.positions[4][2], 1)
  near(evaluate(modifier.smooth(tent, 0.5, 2)).positions[4][2], 0.5)
  fail(modifier.smooth(tent, 1.1), 'modifier.strength')
  fail(modifier.smooth(tent, 0.5, -1), 'modifier.count')
})

test('weld finds neighbours across a cell boundary, retaining per-corner attributes', () => {
  const seam = geometry.create({
    key: 'seam',
    positions: [
      [0.099, 0, 0],
      [2, 0, 0],
      [2, 2, 0],
      [0.101, 0, 0],
      [2, 2, 0],
      [0, 2, 0],
    ],
    corners: [0, 1, 2, 3, 4, 5],
    uv: panel.uv,
  })
  const joined = evaluate(modifier.weld(seam, 0.1))
  assert.equal(joined.positions.length, 4)
  assert.deepEqual(joined.corners, panel.corners)
  assert.deepEqual(joined.uv, panel.uv)
  // Joining only the exact endpoint would create a non-manifold vertex.
  fail(modifier.weld(seam), 'model.nonManifoldVertex')
  const duplicates = geometry.create({
    key: 'duplicate',
    positions: panel.corners.map((i) => panel.positions[i]),
    corners: seam.corners,
    uv: panel.uv,
  })
  const exact = evaluate(modifier.weld(duplicates))
  assert.deepEqual(exact.corners, panel.corners)
  assert.deepEqual(exact.uv, panel.uv)
  const painted = modifier.weld(shape.material(duplicates, 'paint'))
  assert.equal(evaluate(painted).material, 'paint')
  fail(modifier.weld(seam, 4), 'modifier.collapse')
  fail(modifier.weld(panel, -1), 'modifier.tolerance')
})

test('topology edits bake mirrored winding once and preserve source corner orientation', () => {
  const mirror = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1]
  const mirrored = geometry.transform(
    body,
    body.positions.map(() => mirror),
  )
  const split = evaluate(modifier.subdivide(mirrored))
  near(volume(split), 16)
  assert.ok(split.winding.every((w) => w === 1))
  assert.ok(mirrored.winding.every((w) => w === -1))
  near(volume(evaluate(modifier.fillet(mirrored, 0.2))), volume(evaluate(modifier.fillet(body, 0.2))))
})

test('axis modifiers respect translated bounds and preserve keys, bottom and centre-line arc length', () => {
  const shifted = geometry.create({
    ...body,
    positions: body.positions.map(([x, y, z]) => [x + 7, y + 4, z - 3]),
  })
  const taper = evaluate(modifier.taper(shifted, 2))
  assert.deepEqual(taper.positions[0], shifted.positions[0])
  assert.deepEqual(taper.positions[7], [9, 6, -1])
  const twist = evaluate(modifier.twist(shifted, Math.PI / 2))
  assert.deepEqual(twist.positions[7], [8, 6, -4])
  assert.deepEqual(twist.positions[0], shifted.positions[0])
  assert.deepEqual(twist.pointKeys, shifted.pointKeys)
  const bent = evaluate(modifier.bend(shifted, Math.PI / 2))
  near(bent.positions[7][0], 7 + 8 / Math.PI)
  near(bent.positions[7][1], 2 + 8 / Math.PI - 1)
  assert.deepEqual(evaluate(modifier.bend(shifted, 0)).positions, shifted.positions)
  fail(modifier.bend(shifted, 4.5), 'modifier.fold')
  fail(modifier.taper(body, 0), 'modifier.distance')
})

test('collection-provided per-point offsets and normal distances survive save/recompile and failed edits', () => {
  const schema = { height: z.number() }
  const { height } = inputs(schema)
  const vectors = collection.map(collection.range(0, 4), () => list(0, 0, height))
  const raise = modifier.deform(panel, vectors)
  const node = modifier.displace(raise, [0, 0.1, 0, 0.1])
  const plan = value(compile(node, { inputs: schema }))
  const saved = value(compile(JSON.parse(JSON.stringify(plan.document)), { inputs: schema }))
  const a = value(execute(plan, { inputs: { height: 1 } }))
  const b = value(execute(saved, { inputs: { height: 1 } }))
  assert.deepEqual(a, b)
  assert.deepEqual(
    a.positions.map((p) => p[2]),
    [1, 1.1, 1, 1.1],
  )
  assert.deepEqual(evaluate(modifier.displace(panel, 0.5)).positions[0], [0, 0, 0.5])
  fail(modifier.displace(panel, [1, 2]), 'modifier.offsets')
  fail(modifier.deform(panel, [[1, 2, 3]]), 'modifier.offsets')
  const mutable = { height: 0.25 }
  const cut = value(compile(modifier.bevel(body, height), { inputs: schema }))
  const session = value(cut.open({ inputs: { height: () => mutable.height } }))
  try {
    const before = session.read()
    mutable.height = 20
    assert.equal(problem(session.refresh()).code, 'model.collapsedFace')
    assert.equal(session.read(), before)
    mutable.height = 0.5
    assert.notDeepEqual(value(session.refresh()).positions, before.positions)
  } finally {
    session.dispose()
  }
})
