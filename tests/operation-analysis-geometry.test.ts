import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  geometry,
  type Geometry,
  type Vector,
  type Vectors,
} from '../packages/engine/src/geometry/index.js'
import { boxSolid } from '../packages/engine/src/modeling/topology.js'
import {
  collection,
  compile,
  execute,
  fields,
  inputs,
  list,
  lookup,
  modifier,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import * as analysis from '../packages/engine/src/operation/analysis.js'
import { problem, value } from './support/operation.js'

const run = <T>(op: Operation<T>) => execute(value(compile(op)), {})
const read = <T>(op: Operation<T>) => value(run(op))
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} vs ${b}`)
const coordinates = (a: Vector, b: Vector) => {
  assert.equal(a.length, b.length)
  a.forEach((x, i) => near(x, b[i]))
}
function triangles(positions: Vectors, corners: readonly number[] = [0, 1, 2]) {
  return geometry.create({ key: 'sample', positions, corners })
}
function cube(w: number) {
  const { vertices, faces } = boxSolid('box', [w, w, w])
  return triangles(
    vertices,
    faces.flatMap(({ vertices: [a, b, c, d] }) => [a, b, c, a, c, d]),
  )
}
function move(g: Geometry, x: number, y = 0, z = 0) {
  return geometry.create({ ...g, positions: g.positions.map(([a, b, c]) => [a + x, b + y, c + z]) })
}
function combine(a: Geometry, b: Geometry) {
  return triangles(
    [...a.positions, ...b.positions],
    [...a.corners, ...b.corners.map((i) => i + a.positions.length)],
  )
}
const sheet = geometry.create({
  key: 'patch',
  positions: [
    [0, 0, 0],
    [2, 0, 0],
    [0, 2, 0],
  ],
  corners: [0, 1, 2],
  faceKeys: ['top'],
})
const solid = cube(2)

test('AABB and surface measures distinguish unreferenced points, triangle centroids and box centres', () => {
  const g = triangles([...sheet.positions, [8, 0, 0]])
  const m = read(
    fields({
      bounds: analysis.bounds(g),
      center: analysis.center(g),
      area: analysis.area(g),
      centroid: analysis.centroid(g),
    }),
  )
  assert.deepEqual(m.bounds, { min: [0, 0, 0], max: [8, 2, 0] })
  coordinates(m.center, [4, 1, 0])
  near(m.area, 2)
  coordinates(m.centroid, [2 / 3, 2 / 3, 0])
  const both = combine(
    g,
    triangles([
      [3, 0, 0],
      [4, 0, 0],
      [3, 1, 0],
    ]),
  )
  coordinates(read(analysis.centroid(both)), [1.2, 0.6, 0])
  near(read(analysis.area(solid)), 24)
  const remote = move(solid, 1e8, -2e8, 4e8)
  coordinates(read(analysis.centroid(remote)), [1e8, -2e8, 4e8])
  near(read(analysis.volume(remote)), 8)
})

test('volume and containment use closed shells with outward normals and reversed cavities', () => {
  const inner = cube(1)
  const cavity = combine(solid, triangles(inner.positions, [...inner.corners].reverse()))
  near(read(analysis.volume(cavity)), 7)
  const probes = list(list(0, 0, 0), list(0.5, 0, 0), list(0.6, 0, 0), list(1, 1, 1), list(0, 0, 1.3))
  assert.deepEqual(read(collection.map(probes, (p) => analysis.contains(cavity, p))), [
    false,
    true,
    true,
    true,
    false,
  ])
  near(read(analysis.distance(cavity, [0, 0, 0])), 0.5)
  assert.equal(problem(run(analysis.volume(combine(solid, inner)))).code, 'model.winding')
  assert.equal(problem(run(analysis.volume(sheet))).code, 'model.openBoundary')
  assert.equal(problem(run(analysis.contains(sheet, [0, 0, 0]))).code, 'model.openBoundary')
  assert.equal(read(analysis.validate(cavity)).closed, true)
  assert.equal(read(analysis.intersect(solid, inner)), false)
  const loose = triangles([...solid.positions, [1e12, 0, 0]], solid.corners)
  assert.equal(read(analysis.contains(loose, [2, 0, 0])), false)
})

test('mirrors preserve orientation, sample position and face keys without changing source winding', () => {
  const mirror = [-2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1, 0, 4, 0, 0, 1]
  const g = geometry.transform(
    solid,
    solid.positions.map(() => mirror),
  )
  near(read(analysis.volume(g)), 48)
  near(read(analysis.area(g)), 88)
  assert.equal(read(analysis.contains(g, [4, 1, 0])), true)
  const mirrored = geometry.transform(
    sheet,
    sheet.positions.map(() => mirror),
  )
  coordinates(read(analysis.samplePosition(mirrored, 'top', [0, 0.5, 0.5])), [2, 3, 0])
  coordinates(read(analysis.sampleNormal(mirrored, 0, [1, 0, 0])), [0, 0, 1])
  assert.deepEqual(sheet.winding, [1])
})

test('closest point returns a reusable anchor for interiors, each edge and vertices', () => {
  const probes = [
    [
      [0.25, 0.5, -2],
      [0.25, 0.5, 0],
    ],
    [
      [1, -1, 0],
      [1, 0, 0],
    ],
    [
      [-1, 1, 3],
      [0, 1, 0],
    ],
    [
      [1.5, 2.5, 0],
      [0.5, 1.5, 0],
    ],
    [
      [-1, -1, 0],
      [0, 0, 0],
    ],
    [
      [3, 0.2, 1],
      [2, 0, 0],
    ],
    [
      [0, 3, 0],
      [0, 2, 0],
    ],
  ]
  const schema = { p: z.array(z.number()) }
  const { p } = inputs(schema)
  const hit = analysis.closestPoint(sheet, p)
  const plan = value(
    compile(
      fields({
        hit,
        point: analysis.samplePosition(
          sheet,
          lookup(hit, 'face'),
          lookup(lookup(hit, 'anchor'), 'bary'),
        ),
        distance: analysis.distance(sheet, p),
      }),
      { inputs: schema },
    ),
  )
  for (const [p, expected] of probes) {
    const result = value(execute(plan, { inputs: { p } }))
    coordinates(result.hit.position, expected)
    coordinates(result.point, expected)
    near(result.distance, Math.hypot(...p.map((v, i) => v - expected[i])))
    near(result.distance, result.hit.distance)
    assert.equal(result.hit.anchor.face, 'top')
    coordinates(geometry.follow(result.hit.anchor, sheet).position, expected)
  }
})

test('raycast distinguishes misses and hits and interpolation respects corner normals and barycentric domains', () => {
  const g = geometry.create({
    ...sheet,
    normals: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  })
  const hit = read(analysis.raycast(g, [0.4, 0.6, 2], [0, 0, -8]))
  assert.ok(hit)
  near(hit.distance, 2)
  coordinates(hit.anchor.bary, [0.5, 0.2, 0.3])
  assert.equal(read(analysis.raycast(g, [0.4, 0.6, 2], [0, 0, 1])), null)
  assert.equal(read(analysis.raycast(g, [0.4, 0.6, 2], [1, 0, 0])), null)
  coordinates(read(analysis.sampleNormal(g, 'top', [0, 0.5, 0.5])), [0, Math.SQRT1_2, Math.SQRT1_2])
  assert.equal(problem(run(analysis.samplePosition(g, 'missing', [1, 0, 0]))).code, 'geometry.face')
  assert.equal(problem(run(analysis.sampleNormal(g, 0, [1, 1, 0]))).code, 'geometry.bary')
  assert.equal(problem(run(analysis.samplePosition(g, 0, [-1, 1, 1]))).code, 'geometry.bary')
  assert.equal(problem(run(analysis.raycast(g, [1, 1, 1], [0, 0, 0]))).code, 'animation.direction')
})

test('pair contacts distinguish disjoint AABBs, coplanar touches, piercing, parallel layers and identity', () => {
  const rows: [Geometry, boolean][] = [
    [sheet, true],
    [move(sheet, 2), true],
    [move(sheet, 1), true],
    [move(sheet, 1.5, 1.5), false],
    [move(sheet, 0, 0, 0.01), false],
    [
      triangles([
        [0.4, 0.4, 1],
        [0.4, 0.4, -1],
        [0.7, 0, 0],
      ]),
      true,
    ],
    [
      triangles([
        [0.4, 0.4, 0],
        [0.4, 0.4, -1],
        [0.7, 0, -1],
      ]),
      true,
    ],
    [
      triangles([
        [1.6, 1.6, 1],
        [1.6, 1.6, -1],
        [1.9, 1.9, 0],
      ]),
      false,
    ],
  ]
  for (const [g, touches] of rows) {
    assert.equal(read(analysis.intersect(sheet, g)), touches)
    assert.equal(read(analysis.intersect(g, sheet)), touches)
  }
  for (const x of [0, 1.5, 2, 2.01])
    assert.equal(read(analysis.intersect(solid, move(solid, x))), x <= 2)
  assert.equal(
    problem(run(analysis.intersect(sheet, { ...sheet, space: 'other' }))).code,
    'geometry.space',
  )
})

test('manifold diagnosis distinguishes boundaries, bad fans, winding and non-manifold edges', () => {
  assert.deepEqual(read(analysis.validate(sheet)), {
    valid: true,
    manifold: true,
    closed: false,
    selfIntersection: false,
    code: null,
    path: [],
  })
  assert.equal(read(analysis.checkManifold(sheet)), true)
  assert.equal(read(analysis.checkManifold(solid)), true)
  const points = [...sheet.positions, [0, -1, 0], [-1, 0, 0], [0, 0, 1]]
  const cases: [number[], string][] = [
    [[0, 1, 2, 0, 3, 4], 'model.nonManifoldVertex'],
    [[0, 1, 2, 0, 1, 3], 'model.winding'],
    [[0, 1, 2, 1, 0, 3, 1, 0, 5], 'model.nonManifoldEdge'],
    [[0, 1, 2, 2, 1, 0], 'model.duplicateFace'],
    [[1, 0, 4], 'model.degenerateFace'],
  ]
  for (const [corners, code] of cases) {
    const g = triangles(points, corners)
    assert.equal(read(analysis.checkManifold(g)), false)
    const diagnostic = read(analysis.validate(g))
    assert.equal(diagnostic.valid, false)
    assert.equal(diagnostic.code, code)
    assert.equal(diagnostic.selfIntersection, null)
  }
  assert.equal(read(analysis.validate({ ...sheet, winding: [0] })).code, 'geometry.winding')
  assert.equal(read(analysis.validate({} as Geometry)).code, 'geometry.structure')
  assert.equal(read(analysis.validate({ ...sheet, corners: [0, 1, 6] })).code, 'geometry.index')
  assert.equal(problem(run(analysis.area(triangles(points, [1, 0, 4])))).code, 'geometry.degenerateFace')
})

test('self-intersection excludes shared topology and catches coplanar and transverse collisions', () => {
  assert.equal(read(analysis.checkSelfIntersection(solid)), false)
  assert.equal(read(analysis.checkSelfIntersection(combine(solid, move(solid, 4)))), false)
  for (const other of [
    move(sheet, 0.25),
    triangles([
      [1, 0.2, 1],
      [1, 0.2, -1],
      [0.2, 1, 0],
    ]),
  ]) {
    const both = combine(sheet, other)
    assert.equal(read(analysis.checkManifold(both)), true)
    assert.equal(read(analysis.checkSelfIntersection(both)), true)
    const report = read(analysis.validate(both))
    assert.equal(report.valid, false)
    assert.equal(report.manifold, true)
    assert.equal(report.selfIntersection, true)
    assert.equal(report.code, 'model.selfIntersection')
  }
  const folded = triangles([...sheet.positions, [0.2, 0.5, 0]], [0, 1, 2, 1, 0, 3])
  assert.equal(read(analysis.checkSelfIntersection(folded)), true)
  assert.equal(
    read(
      analysis.checkSelfIntersection(triangles([...sheet.positions, [0.2, 0.5, 1]], [0, 1, 2, 1, 0, 3])),
    ),
    false,
  )
  assert.equal(read(analysis.checkSelfIntersection(combine(solid, move(solid, 1)))), true)
})

test('assembly clearance includes skew edge interiors, projected vertices, parallel faces and contact', () => {
  const a = triangles([
    [-1, 0, 0],
    [1, 0, 0],
    [0, 0, -1],
  ])
  const b = triangles([
    [0, -1, 3],
    [0, 1, 3],
    [0, 0, 4],
  ])
  const vertex = triangles([
    [0.5, 0.5, 1],
    [0.5, 0.7, 2],
    [0.4, 0.5, 2],
  ])
  const cases: [Geometry, Geometry, number][] = [
    [a, b, 3],
    [a, move(b, 0, 0, -3.4), 0],
    [sheet, vertex, 1],
    [solid, cube(1), 0.5],
    [solid, move(solid, 0, 0, -2.002), 0.002],
    [solid, move(solid, 3, 3, 3), Math.sqrt(3)],
    [solid, move(solid, 1), 0],
    [sheet, move(sheet, 1), 0],
    [sheet, move(sheet, 1.5, 1.5), Math.SQRT1_2],
  ]
  for (const [first, second, expected] of cases) {
    near(read(analysis.distance(first, second)), expected)
    near(read(analysis.distance(second, first)), expected)
  }
  assert.equal(
    problem(run(analysis.distance(sheet, { ...sheet, space: 'other' }))).code,
    'geometry.space',
  )
})

test('stored modifier and clearance declarations retain their last valid result after failed edits', () => {
  const schema = { depth: z.number() }
  const { depth } = inputs(schema)
  const plate = modifier.solidify(sheet, depth)
  const stop = move(sheet, 0, 0, -1)
  const query = fields({
    volume: analysis.volume(plate),
    gap: analysis.distance(plate, stop),
    contact: analysis.intersect(plate, stop),
    closed: lookup(analysis.validate(plate), 'closed'),
  })
  const opts = { inputs: schema }
  const built = value(compile(query, opts))
  const saved = JSON.parse(JSON.stringify(built.document)) as typeof built.document
  const plan = value(compile(saved, opts))
  let height = 0.25
  const session = value(plan.open({ inputs: { depth: () => height } }))
  try {
    const first = session.read()
    near(first.volume, 0.5)
    near(first.gap, 0.75)
    assert.ok(first.closed && !first.contact)
    height = 0
    assert.equal(problem(session.refresh()).code, 'modifier.distance')
    assert.deepEqual(session.read(), first)
    height = 1.25
    const last = value(session.refresh())
    near(last.volume, 2.5)
    near(last.gap, 0)
    assert.ok(last.closed && last.contact)
  } finally {
    session.dispose()
  }
})
