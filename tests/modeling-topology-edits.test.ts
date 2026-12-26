import assert from 'node:assert/strict'
import test from 'node:test'
import { bevelBox, insetFace, extrudeFace } from '../packages/engine/src/modeling/edits.js'
import { validateSolid } from '../packages/engine/src/modeling/quality.js'
import {
  boxSolid,
  faceArea,
  faceNormal,
  inspectTopology,
  solidVolume,
} from '../packages/engine/src/modeling/topology.js'
import type { Solid } from '../packages/engine/src/modeling/solid.js'
import { EngineFault } from '../packages/engine/src/result.js'

const top = (shape: Solid) => shape.faces.find((f) => faceNormal(shape, f)[1] >= 0.999999)!
function near(value: number, expected: number, epsilon = 1e-8) {
  assert.ok(Math.abs(value - expected) <= epsilon, `${value} differs from ${expected}`)
}

function build(width: number, bevel: boolean, lift = 0.5) {
  const source = boxSolid('plate', [width, 4, 6])
  const trimmed = bevel ? bevelBox(source, 'trim', 0.2) : source
  const roof = top(trimmed)
  const border = insetFace(trimmed, roof, 'border', 0.2)
  const raised = extrudeFace(border.solid, border.inner, 'lift', lift)
  return { source, trimmed, roof, border, raised }
}

test('P1-A: independently measured volume, maximum height, closed edge pairs and face counts', () => {
  for (const [width, bevel, volume] of [
    [8, false, 213.28],
    [8, true, 209.32266666666666],
    [10, false, 266.88],
    [10, true, 262.36266666666666],
  ] as const) {
    const { source, trimmed, roof, border, raised } = build(width, bevel)
    const trim = bevel ? 0.4 : 0
    near(faceArea(trimmed, roof), (width - trim) * (6 - trim))
    near(faceArea(border.solid, border.inner), (width - trim - 0.4) * (6 - trim - 0.4))
    const { solid } = raised
    assert.equal(solid.faces.length, bevel ? 34 : 14)
    assert.equal(
      solid.faces.reduce((n, f) => n + f.vertices.length - 2, 0),
      bevel ? 60 : 28,
    )
    assert.equal(Math.max(...solid.vertices.map((p) => p[1])), 2.5)
    near(solidVolume(solid), volume, 0.0001)
    near(solidVolume(source), width * 4 * 6)
    assert.equal(solid.faces.includes(roof), false)
    assert.equal(solid.faces.includes(border.inner), false)
    assert.equal(border.rim.length, 4)
    assert.equal(raised.sides.length, 4)
    const { vertices, edges, faces, corners } = inspectTopology(solid)
    assert.equal(vertices.length - edges.length + faces.length, 2)
    for (const edge of edges) {
      assert.equal(edge.corners.length, 2)
      assert.notEqual(corners[edge.corners[0]].vertex, corners[edge.corners[1]].vertex)
    }
    validateSolid(solid)
  }
})

test('P1-B: named outputs have stable ancestry across width and height changes', () => {
  const a = build(8, true),
    b = build(10, true),
    c = build(10, true, 0.3)
  const { roof, border, raised } = b
  assert.deepEqual(roof.key, ['plate', 'face', '+Y'])
  assert.deepEqual(border.inner.key, ['border', 'inner', roof.key])
  assert.deepEqual(raised.cap.key, ['lift', 'cap', border.inner.key])
  assert.deepEqual(raised.cap.parents, [border.inner.key])
  for (const [source, pieces] of [
    [roof, border.rim],
    [border.inner, raised.sides],
  ] as const) {
    const parents = pieces.map((piece) => piece.parents!)
    assert.ok(parents.every((p) => p.length === 2 && p[1][0] === 'edge'))
    for (const p of parents) assert.deepEqual(p[0], source.key)
    assert.equal(new Set(parents.map((p) => JSON.stringify(p[1]))).size, 4)
  }
  for (const other of [a, c]) {
    assert.deepEqual(
      other.raised.solid.faces.map((f) => f.key),
      raised.solid.faces.map((f) => f.key),
    )
    assert.deepEqual(other.raised.solid.vertexKeys, raised.solid.vertexKeys)
  }
  near(Math.max(...c.raised.solid.vertices.map((p) => p[1])), 2.3)
  assert.deepEqual(c.border.solid, b.border.solid)
  assert.ok(Object.isFrozen(raised.cap.uv[0]))
})

test('P1-B: retain cap role, interpolate corner UVs, project new walls, preserve the input', () => {
  const plain = boxSolid('panel', [10, 4, 6])
  const input = { ...plain, faces: plain.faces.map((f) => ({ ...f, material: 'paint', role: 'skin' })) }
  const body = bevelBox(input, 'cut', 0.2)
  assert.ok(!Object.isFrozen(input.faces[0]))
  const roof = top(body)
  const border = insetFace(body, roof, 'edge', 0.2)
  const raised = extrudeFace(border.solid, border.inner, 'raise', 0.5)
  assert.deepEqual(raised.cap.uv, border.inner.uv)
  near(raised.cap.uv[0][0], 0.4 / 10)
  near(raised.cap.uv[0][1], 0.4 / 6)
  assert.equal(raised.cap.role, 'skin')
  assert.equal(raised.cap.material, 'paint')
  for (const f of [...body.faces.slice(6), ...border.rim, ...raised.sides]) {
    assert.equal(f.material, 'paint')
    assert.equal(f.role, undefined)
  }
  for (const [i, rim] of border.rim.entries()) {
    assert.deepEqual(rim.uv[0], roof.uv[i])
    assert.deepEqual(rim.uv[3], raised.cap.uv[i])
    near(raised.sides[i].uv[3][1], 0.5)
  }
  const cap = extrudeFace(raised.solid, raised.cap, 'taller', 0.1)
  near(solidVolume(cap.solid) - solidVolume(raised.solid), 9.2 * 5.2 * 0.1)
})

test('P1-C: refuse a collapsed edge, mixed bevel materials, stale faces and unsupported bevel shapes', () => {
  const { source, trimmed, roof, border } = build(10, true)
  for (const tooWide of [2.8, 2.9, 7]) {
    assert.throws(
      () => insetFace(trimmed, roof, 'bad', tooWide),
      (error) => {
        assert.ok(error instanceof EngineFault)
        assert.equal(error.data.code, 'model.collapsedFace')
        assert.deepEqual(error.data.path, ['distance'])
        return true
      },
    )
  }
  assert.throws(() => extrudeFace(border.solid, roof, 'bad', 0.5), /model.selectionOwner/)
  assert.throws(() => bevelBox(trimmed, 'bad', 0.2), /model.bevelShape/)
  assert.throws(() => bevelBox(source, 'bad', 2), /model.collapsedFace/)
  const conflict = {
    ...source,
    faces: source.faces.map((f, i) => (i === 0 ? { ...f, material: 'wood' } : f)),
  }
  assert.throws(() => bevelBox(conflict, 'bad', 0.2), /model.materialConflict/)
  near(solidVolume(trimmed), 238.44266666666667)
})

test('P1: the same operations work on a sloping triangular junction', () => {
  const cut = bevelBox(boxSolid('cabinet', [3, 4, 7]), 'round', 0.4)
  const triangle = cut.faces.find((face) => face.vertices.length === 3)!
  const { solid, inner, rim } = insetFace(cut, triangle, 'frame', 0.05)
  assert.equal(rim.length, 3)
  const result = extrudeFace(solid, inner, 'light', 0.2)
  assert.equal(result.sides.length, 3)
  near(solidVolume(result.solid) - solidVolume(cut), faceArea(solid, inner) * 0.2)
})

test('P1-B: editing a shallow-frozen solid never freezes or aliases the caller’s vertex and key data', () => {
  const input = Object.freeze(structuredClone(boxSolid('panel', [10, 4, 6])))
  const bevel = bevelBox(input, 'cut', 0.2)
  const inset = insetFace(input, top(input), 'frame', 0.2)
  const raised = extrudeFace(input, top(input), 'lift', 0.5)
  assert.ok(!Object.isFrozen(input.faces[0].key))
  assert.ok(!Object.isFrozen(input.vertices[0]))
  assert.notEqual(bevel.faces[0].key, input.faces[0].key)
  assert.notEqual(inset.solid.vertices[0], input.vertices[0])
  assert.notEqual(raised.solid.vertices[0], input.vertices[0])
  assert.ok(inset.solid.faces.includes(inset.inner))
  assert.ok(raised.solid.faces.includes(raised.cap))
})
