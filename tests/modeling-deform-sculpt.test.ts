import assert from 'node:assert/strict'
import test from 'node:test'
import { plantShapes, stemBrush } from '../examples/procedural-modeling/p4-plant-shapes.js'
import { assetPart, openSculptPreview, sculptPart } from '../packages/engine/src/modeling/deform.js'
import { boxSolid, materializeModel, validateSolid } from '../packages/engine/src/modeling/index.js'
import { EngineFault } from '../packages/engine/src/result.js'
import { deriveTangents } from '../packages/rendering/src/host/index.js'
import { value, problem } from './support/operation.js'

const shapes = plantShapes()
const ref = { id: 'stem', asset: 'stemShape', version: '1' }
const original = assetPart(ref, { shapes })
const brush = stemBrush()
const code = (code: string) => (error: unknown) =>
  error instanceof EngineFault && error.data.code === code

test('P4-C: brush changes only the keyed ring and leaves shared geometry, corners and sockets intact', () => {
  const other = { ...original, id: 'unmodified' }
  const changed = sculptPart(original, brush)
  validateSolid(changed.solid)
  assert.equal(other.solid, original.solid)
  assert.equal(changed.solid.faces, original.solid.faces)
  assert.equal(changed.solid.vertexKeys, original.solid.vertexKeys)
  assert.equal(changed.deformation!.attachments, original.deformation!.attachments)
  const affected = new Set<number>()
  for (const [i, p] of original.solid.vertices.entries()) {
    const w =
      p[1] < 0.25 || p[1] > 0.75
        ? 0
        : Math.max(0, 1 - Math.hypot(p[0] - 0.125, p[1] - 0.5, p[2]) / 0.25) ** 2
    const v = changed.solid.vertices[i]
    assert.deepEqual(v, [p[0] + w * 0.04, p[1], p[2]])
    if (v[0] !== p[0]) affected.add(i)
    else assert.equal(v, p)
    if (p[0] === 0.125 && p[1] === 1.5) assert.deepEqual(v, p)
  }
  for (const [y, expected] of [
    [0.5, 0.04],
    [0.625, 0.01],
    [0.75, 0],
  ]) {
    const i = original.solid.vertices.findIndex((p) => p[0] === 0.125 && p[1] === y)
    assert.equal(changed.solid.vertices[i][0], 0.125 + expected)
    assert.equal(other.solid.vertices[i][0], 0.125)
  }
  assert.deepEqual(
    changed.deformation!.sculpt!.changedFaces,
    original.solid.faces.filter((f) => f.vertices.some((v) => affected.has(v))).map((f) => f.key),
  )
  const second = sculptPart(changed, { ...brush, id: 'two', input: 'sculpted' })
  const start = original.solid.vertices.findIndex((p) => p[0] === 0.125 && p[1] === 0.5)
  assert.equal(second.solid.vertices[start][0], 0.165 + 0.04 * (1 - 0.04 / 0.25) ** 2)
})

test('P4-C: patch only affected corners with the host tangent builder, including both sides of a seam', () => {
  const work: number[] = []
  const before = value(
    openSculptPreview(original, 0, (mesh) => {
      work.push(mesh.indices.length / 3)
      return deriveTangents(mesh)
    }),
  )
  const prior = structuredClone(before.artifact)
  const changed = sculptPart(original, brush)
  const preview = value(before.update(changed, 1))
  assert.deepEqual(work, [544, changed.deformation!.sculpt!.changedFaces.length])
  assert.ok(work[1] > 0 && work[1] < work[0])
  assert.deepEqual(before.artifact, prior)
  const full = value(materializeModel([changed], 1)).meshes[0]
  assert.deepEqual(preview.artifact.meshes[0], { ...full, tangents: deriveTangents(full) })
  assert.equal(problem(preview.update(changed, 2)).code, 'model.stale')
  assert.equal(problem(before.update(changed, 0)).code, 'model.stale')
  const empty = sculptPart(original, { ...brush, delta: [0, 0, 0] })
  assert.equal(value(before.update(empty, 1)).artifact.meshes[0], before.artifact.meshes[0])
  assert.equal(work.length, 2)
})

test('P4-C: reject unapproved inputs, invalid keys, degenerate brushes and non-triangular meshes', () => {
  assert.throws(() => assetPart(ref), code('model.missingAsset'))
  assert.throws(() => assetPart({ ...ref, version: '2' }, { shapes }), code('model.assetVersion'))
  assert.throws(
    () =>
      assetPart(ref, {
        shapes: { stemShape: { ...shapes.stemShape, attachments: { leaf: ['absent'] } } },
      }),
    code('model.attachment'),
  )
  assert.throws(() => sculptPart(original, { ...brush, keys: [] }), code('model.missing'))
  assert.throws(() => sculptPart(original, { ...brush, keys: [['absent']] }), code('model.missing'))
  assert.throws(
    () => sculptPart(original, { ...brush, keys: [brush.keys[0], brush.keys[0]] }),
    code('model.duplicateKey'),
  )
  assert.throws(() => sculptPart(original, { ...brush, radius: 0 }), code('model.radius'))
  assert.throws(() => sculptPart(original, { ...brush, center: [Infinity, 0, 0] }))
  assert.throws(
    () => sculptPart({ ...original, solid: boxSolid('box', [1, 1, 1]) }, brush),
    code('model.triangles'),
  )
  const leaf = assetPart({ id: 'leaf', asset: 'leafShape', version: '1' }, { shapes })
  assert.throws(
    () =>
      sculptPart(leaf, {
        ...brush,
        center: [0.625, 1.25, 0],
        delta: [0, 0.25, 0],
        keys: [['leaf', 'vertex', 'b']],
      }),
    code('model.degenerateFace'),
  )
})
