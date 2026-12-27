import assert from 'node:assert/strict'
import test from 'node:test'
import {
  boxSolid,
  faceArea,
  faceNormal,
  inspectTopology,
  solidVolume,
} from '../packages/engine/src/modeling/topology.js'
import { validateSolid } from '../packages/engine/src/modeling/quality.js'
import type { Solid, SolidFace } from '../packages/engine/src/modeling/solid.js'
import type { XYZ } from '../packages/engine/src/modeling/schema.js'

const box = boxSolid('body', [10, 4, 6])

test('a shared diagonal cannot masquerade as a disconnected UV seam', () => {
  const quad = (i: number): SolidFace => ({
    key: [String(i)],
    vertices: [i, i + 1, i + 2, i + 3],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  })
  const crossing: Solid = {
    vertices: [
      [-1, 0, 0],
      [0, -1, 0],
      [1, 0, 0],
      [0, 1, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [1, 0, 0],
      [0, 0, -1],
    ],
    faces: [quad(0), quad(4)],
  }
  assert.throws(() => validateSolid(crossing, 'surface'), /model.selfIntersection/)
})
const triangle = (name: string, ...vertices: number[]): SolidFace => ({
  key: [name],
  vertices,
  uv: [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
})

test('P0-B: a corner describes one side of a UV seam without splitting its vertex', () => {
  validateSolid(box)
  const { vertices, edges, faces, corners } = inspectTopology(box)
  assert.deepEqual([vertices.length, edges.length, faces.length, corners.length], [8, 12, 6, 24])
  assert.ok(edges.every((e) => e.corners.length === 2))
  for (const e of edges) {
    const [a, b] = e.corners.map((i) => corners[i])
    assert.notEqual(a.vertex, b.vertex)
    assert.notEqual(a.face, b.face)
  }
  const at = corners.filter((c) => c.vertex === 7)
  assert.equal(at.length, 3)
  assert.ok(new Set(at.map((c) => c.uv.join())).size > 1)
  const top = faces.filter((f) => faceNormal(box, f)[1] > 0.99)
  assert.equal(top.length, 1)
  assert.deepEqual(top[0].key, ['body', 'face', '+Y'])
  assert.equal(faceArea(box, top[0]), 60)
  assert.equal(solidVolume(box), 240)
  const resized = inspectTopology(boxSolid('body', [8, 4, 6]))
  assert.deepEqual(
    resized.edges.map((e) => e.key),
    edges.map((e) => e.key),
  )
  assert.deepEqual(
    resized.vertices.map((v) => v.key),
    vertices.map((v) => v.key),
  )
})

test('P0-C: a sheet and two disconnected triangles have different boundaries at the same coordinates', () => {
  const shared: Solid = {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ],
    faces: [triangle('a', 0, 1, 2), triangle('b', 0, 2, 3)],
  }
  const split: Solid = {
    vertices: [...shared.vertices, shared.vertices[0], shared.vertices[2]],
    faces: [shared.faces[0], triangle('b', 4, 5, 3)],
  }
  for (const [sheet, expected] of [
    [shared, 4],
    [split, 6],
  ] as const) {
    validateSolid(sheet, 'surface')
    assert.equal(inspectTopology(sheet).edges.filter((e) => e.corners.length === 1).length, expected)
    assert.throws(() => validateSolid(sheet), /model.openBoundary/)
  }
  const line: Solid = {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
    ],
    faces: [triangle('flat', 0, 1, 2)],
  }
  for (const usage of ['surface', 'solid'] as const)
    assert.throws(() => validateSolid(line, usage), /model.degenerateFace/)
})

test('invalid corners, duplicate faces, disconnected fans and reversed solids are rejected', () => {
  const [first, ...rest] = box.faces
  assert.throws(() => validateSolid({ ...box, faces: [{ ...first, uv: [] }, ...rest] }), /model.uv/)
  assert.throws(
    () => validateSolid({ ...box, faces: [{ ...first, vertices: [0, 1, 2, 8] }, ...rest] }),
    /model.index/,
  )
  assert.throws(
    () => validateSolid({ ...box, faces: [...box.faces, { ...first, key: ['copy'] }] }),
    /model.duplicateFace/,
  )
  const reverse = (f: SolidFace) => ({ ...f, vertices: [...f.vertices].reverse() })
  assert.throws(() => validateSolid({ ...box, faces: [reverse(first), ...rest] }), /model.winding/)
  assert.throws(() => validateSolid({ ...box, faces: box.faces.map(reverse) }), /model.winding/)
  const shared = { vertices: box.vertices, faces: [triangle('a', 0, 1, 2), triangle('b', 0, 4, 6)] }
  assert.throws(() => validateSolid(shared, 'surface'), /model.nonManifoldVertex/)
})

test('self-intersection includes coplanar overlap and a piercing with no vertex inside the other triangle', () => {
  const check = (other: XYZ[]) =>
    validateSolid(
      {
        vertices: [[-1, 0, 0], [1, 0, 0], [0, 1, 0], ...other],
        faces: [triangle('horizontal', 0, 1, 2), triangle('other', 3, 4, 5)],
      },
      'surface',
    )
  assert.throws(
    () =>
      check([
        [-1, 0.4, 0],
        [1, 0.4, 0],
        [0, -1, 0],
      ]),
    /model.selfIntersection/,
  )
  assert.throws(
    () =>
      check([
        [0, -1, -1],
        [0, 3, -1],
        [0, 0, 1],
      ]),
    /model.selfIntersection/,
  )
  check([
    [0, -1, 1],
    [0, 3, 1],
    [0, 0, 2],
  ])
})
