import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  combineDistance,
  distanceSphere,
  extractVolumeSurface,
  sampleVolume,
  validateSolid,
  solidVolume,
  openModelSource,
  workshopV3,
  materializeModel,
  pickModelFace,
  type VolumeSampleOptions,
  type ElementKey,
} from '../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../packages/engine/src/result.js'
import { sphereSource, verifyUnitSphere } from '../examples/procedural-modeling/p4-volume.js'

const ball = distanceSphere({ id: 'ball', center: [0, 0, 0], radius: 1 })
const options = { id: 'fruit', input: 'grid', method: 'tetra6', iso: 0 } as const
const sample: VolumeSampleOptions = {
  id: 'grid',
  input: 'ball',
  origin: [-1.5, -1.5, -1.5],
  spacing: 0.25,
  count: [13, 13, 13],
  edge: 'reject',
}
function read<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

test('P4-B: public workshop v3 keeps six axis crossings and improves enclosed volume at twice the resolution', () => {
  let previous = Infinity
  for (const h of [0.125, 0.0625]) {
    const opened = read(openModelSource(sphereSource(h), workshopV3))
    const { solid } = opened.parts[0]
    const observed = verifyUnitSphere(solid, h)
    assert.ok(observed.volumeError < previous)
    previous = observed.volumeError
    assert.deepEqual(observed.rays, [1, 1, 1, 1, 1, 1])
    assert.deepEqual(
      [observed.vertices, observed.triangles],
      h === 0.125 ? [3500, 6996] : [14264, 28524],
    )
    const report = opened.volumeReports![0]
    assert.equal(report.mapping.children.length, observed.triangles)
    assert.equal(report.mapping.children[0], solid.faces[0].key)
    assert.deepEqual(report.mapping.cause, ['ball', 'grid', 'fruit'])
    assert.equal(report.scalarErrorBound.unit, 'm')
    assert.equal(report.contacts.points, 12)
    const axes = solid.vertexKeys!.filter((key) => key[3][0] === 'point')
    assert.equal(axes.length, 6)
  }
})

test('P4-B: source restoration, UV seams and editable face pins survive the same grid only', () => {
  const source = sphereSource(0.25)
  const reopened = read(openModelSource(parse(stringify(source)), workshopV3))
  const original = read(openModelSource(JSON.parse(JSON.stringify(source)), workshopV3))
  assert.deepEqual(original.parts, reopened.parts)
  assert.deepEqual(original.volumeReports, reopened.volumeReports)
  const artifact = read(materializeModel(original.parts, 4))
  const pin = read(pickModelFace(artifact, { revision: 4, instance: 'draw0', triangle: 0 })).face
  const solid = original.parts[0].solid
  const seams = new Map<number, Set<string>>()
  const adjacent = new Map<number, Set<string | ElementKey>>()
  for (const face of solid.faces) {
    face.vertices.forEach((v, i) => {
      if (!seams.has(v)) seams.set(v, new Set())
      if (!adjacent.has(v)) adjacent.set(v, new Set())
      seams.get(v)!.add(face.uv[i].join())
      adjacent.get(v)!.add(face.key[3])
    })
  }
  assert.ok([...seams.values()].some((set) => set.size > 1))
  assert.ok([...adjacent.values()].some((set) => set.size > 1))
  const painted = (h: number) => {
    const next = sphereSource(h)
    next.program.compose.push({
      use: 'faces.attribute@1',
      options: {
        id: 'paint',
        input: 'fruit',
        faces: { keys: JSON.parse(JSON.stringify([pin])) },
        name: 'material',
        value: 'amber',
      },
    })
    next.outputs = ['paint']
    return openModelSource(next, workshopV3)
  }
  assert.equal(read(painted(0.25)).parts[0].solid.faces[0].material, 'amber')
  const stale = painted(0.125)
  assert.ok(!stale.ok)
  assert.equal(stale.error.code, 'model.missing')
  assert.deepEqual(stale.error.path.slice(-3), ['faces', 'keys', 0])
  assert.throws(() => validateSolid({ ...solid, faces: solid.faces.slice(1) }), /model.openBoundary/)
  const [first, ...rest] = solid.faces
  assert.throws(
    () =>
      validateSolid({
        ...solid,
        faces: [{ ...first, vertices: [...first.vertices].reverse() }, ...rest],
      }),
    /model.winding/,
  )
})

test('P4-B: combined fields use both source branches and explicitly downgrade accuracy', () => {
  for (const operation of ['union', 'difference'] as const) {
    const opened = read(openModelSource(sphereSource(0.25, operation), workshopV3))
    const report = opened.volumeReports![0]
    assert.deepEqual(report.mapping.cause, ['ball', 'tool', 'pair', 'grid', 'fruit'])
    assert.equal(report.inputGuarantee, 'signOnly')
    assert.ok(report.losses.some((loss) => loss.item === 'exactDistance'))
    const volume = solidVolume(opened.parts[0].solid)
    assert.ok(operation === 'union' ? volume > (4 * Math.PI) / 3 : volume < (4 * Math.PI) / 3)
  }
})

test('P4-B: empty difference, exterior contact, nonfinite samples, capacity and Float32 collapse reject the entire extraction', () => {
  const empty = combineDistance(
    { id: 'empty', left: 'ball', right: 'ball', operation: 'difference' },
    ball,
    ball,
  )
  assert.throws(
    () => extractVolumeSurface(options, sampleVolume({ ...sample, input: 'empty' }, empty)),
    /model.emptyShape/,
  )
  const touching = sampleVolume({ ...sample, origin: [-1, -1, -1], count: [9, 9, 9] }, ball)
  assert.throws(
    () => extractVolumeSurface(options, touching),
    (error) => {
      assert.ok(error instanceof EngineFault)
      assert.equal(error.data.code, 'model.volumeBoundary')
      assert.deepEqual(error.data.path, ['fruit', 'point', 4, 4, 0])
      return true
    },
  )
  const grid = sampleVolume(sample, ball)
  assert.throws(() => extractVolumeSurface(options, { ...grid, at: () => NaN }), /model.sample/)
  for (const limits of [{ maxFaces: 1 }, { maxVertices: 2 }])
    assert.throws(() => extractVolumeSurface(options, grid, limits), /model.limit/)
  const distant = distanceSphere({ id: 'ball', center: [1e9, 1e9, 1e9], radius: 1 })
  const far = sampleVolume({ ...sample, origin: [1e9 - 1.5, 1e9 - 1.5, 1e9 - 1.5] }, distant)
  assert.throws(() => extractVolumeSurface(options, far), /model.precision/)
})
