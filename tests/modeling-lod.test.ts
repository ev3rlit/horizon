import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { boltPart, shipLOD } from '../examples/procedural-modeling/p3-lod.js'
import {
  pickModelFace,
  repickModelFace,
  selectModelLevel,
  type XYZ,
} from '../packages/engine/src/modeling/index.js'
import { problem, value } from './support/operation.js'

const eye: XYZ = [0, 36, 0]
const near = shipLOD(0),
  far = shipLOD(1)
const centre: XYZ = [-6, -29.5, 0]
const bolt: XYZ = [0, 2.16 - 36, 6]

// Independent CPU visibility against the actual reduced render indices. The B05 assemblies
// are translations only, so the ray can be translated without changing its parameter.
function visible(frame: ReturnType<typeof shipLOD>, direction: XYZ) {
  const line = new Ray(new Vector3(...eye), new Vector3(...direction).normalize())
  let first: { instance: string; distance: number; triangle: number } | undefined
  const p = new Vector3()
  for (const draw of frame.world.instances) {
    const mesh = frame.world.meshes.find((m) => m.id === draw.mesh)!
    const point = (k: number) =>
      new Vector3().fromArray(mesh.positions, mesh.indices[k] * 3).add(new Vector3(...draw.position))
    for (let i = 0; i < mesh.indices.length; i += 3) {
      if (!line.intersectTriangle(point(i), point(i + 1), point(i + 2), true, p)) continue
      const distance = line.origin.distanceTo(p)
      if (!first || distance < first.distance) first = { instance: draw.id, triangle: i / 3, distance }
    }
  }
  if (!first) throw Error('No visible surface')
  return first
}

test('P3-B: simplified triangles do not index the source map. The two cap fans resolve to one key', () => {
  const shown = visible(far, centre)
  assert.equal(shown.instance, far.plate)
  const draw = far.artifact.instances.find((i) => i.id === far.plate)!
  assert.equal(draw.mesh.faces.length, 60)
  assert.equal(far.world.meshes.find((m) => m.id === draw.mesh.id)!.indices.length / 3, 24)
  assert.equal(
    problem(pickModelFace(far.artifact, { ...shown, revision: 1, level: 1 })).code,
    'model.selectionLevel',
  )
  const ray = { revision: 1, instance: shown.instance, origin: eye, direction: centre }
  const result = value(repickModelFace(far.artifact, ray))
  assert.deepEqual(result.face, ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]])
  assert.equal(result.part, 'ship/armor/port')
  assert.equal(
    problem(repickModelFace(far.artifact, { ...ray, revision: 0 })).code,
    'model.staleDisplay',
  )
  assert.equal(
    problem(repickModelFace(far.artifact, { ...ray, direction: [0, 0, 0] })).code,
    'model.ray',
  )
  const edgeX = draw.matrix[9] + Math.fround(4.6)
  for (const direction of [
    [edgeX, -29.5, 0],
    [0, 1, 0],
  ] as const)
    assert.deepEqual(value(repickModelFace(far.artifact, { ...ray, direction })), {
      part: 'ship/armor/port',
      instance: shown.instance,
    })
})

test('P3-B: a procedural detail disappears from the view and selection map but remains addressable in source', () => {
  assert.equal(visible(near, bolt).instance, 'drawBolt')
  assert.equal(visible(far, bolt).instance, 'draw0')
  const shot = { revision: 0, instance: 'drawBolt', origin: eye, direction: bolt }
  assert.equal(value(repickModelFace(near.artifact, shot)).part, boltPart)
  assert.equal(
    problem(repickModelFace(far.artifact, { ...shot, revision: 1 })).code,
    'model.selectionOwner',
  )
  const behind = value(repickModelFace(far.artifact, { ...shot, revision: 1, instance: 'draw0' }))
  assert.equal(behind.part, 'ship/hull')
  assert.deepEqual(behind.face, ['body', 'face', '+Y'])
  assert.ok(far.source.instances.some((i) => i.part === boltPart))
  assert.ok(!far.artifact.instances.some((i) => i.part === boltPart))
})

test('P3-B: required mounts and apertures survive reduction or publication is rejected', () => {
  const { source } = near
  assert.equal(
    problem(selectModelLevel(source, { omit: ['ship/engine'], required: [{ part: 'ship/engine' }] }))
      .code,
    'model.requiredPart',
  )
  const mesh = source.instances.find((i) => i.part === 'ship/hull')!.mesh
  const required = [{ part: 'ship/hull', face: ['body', 'face', '+Y'] }]
  const indices = mesh.indices.filter((_, i) => mesh.faces[Math.floor(i / 3)][2] !== '+Y')
  assert.equal(
    problem(selectModelLevel(source, { omit: [], required, reductions: [{ mesh: mesh.id, indices }] }))
      .code,
    'model.requiredFace',
  )
  assert.equal(
    problem(
      selectModelLevel(source, {
        omit: [],
        required,
        reductions: [{ mesh: mesh.id, indices: Uint32Array.of(0, 1, mesh.vertices.length) }],
      }),
    ).code,
    'model.index',
  )
})
