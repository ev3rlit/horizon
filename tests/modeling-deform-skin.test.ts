import test from 'node:test'
import assert from 'node:assert/strict'
import {
  windRig,
  windSample,
  windSkin,
  windWeights,
} from '../examples/procedural-modeling/p4-plant-wind.js'
import {
  materializeModel,
  openModelSource,
  poseModel,
  workshopV3,
  type ModelAssets,
  type Solid,
  type VertexWeights,
} from '../packages/engine/src/modeling/index.js'
import { modelWorld } from '../packages/rendering/src/host/index.js'
import { problem, value } from './support/operation.js'

const shape = { asset: 'triangle', version: '1' }
const triangle: Solid = {
  vertices: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  vertexKeys: [['a'], ['b'], ['c']],
  faces: [
    {
      key: ['abc'],
      vertices: [0, 1, 2],
      uv: [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
    },
  ],
}
const options = windSkin('bound', 'pre', 'triangleWeights')
const placement = { id: 'pre', input: 'raw', position: [0, 0, 0], scale: [1, 1, 1] }
const source = {
  kind: 'modeling.source',
  version: 1,
  id: 'weighted',
  library: workshopV3.name,
  unit: 'm',
  angle: 'rad',
  seed: 7,
  program: {
    version: 1,
    compose: [
      { use: 'part.asset@1', options: { id: 'raw', ...shape } },
      { use: 'part.place@1', options: placement },
      { use: 'part.skin@1', options },
      { use: 'part.place@1', options: { id: 'copy', input: 'bound', position: [5, 1, 3] } },
    ],
  },
  outputs: ['bound', 'copy'],
}
function assets(w: number, rows?: readonly VertexWeights[], height = 0, restAngle = 0): ModelAssets {
  return {
    shapes: { triangle: { version: '1', space: 'local', unit: 'm', usage: 'surface', solid: triangle } },
    rigs: { plantRig: { version: '1', rig: windRig(height, Math.PI / 2, restAngle) } },
    weights: {
      triangleWeights: { version: '1', shape, rows: rows ?? windWeights(triangle, () => w).reverse() },
    },
  }
}
function near(point: ArrayLike<number>, target: number[], tol = 1e-9) {
  assert.equal(point.length, target.length)
  target.forEach((x, i) => assert.ok(Math.abs(point[i] - x) <= tol, point[i] + ' != ' + x))
}

test('P4-D: bind once by key, blend a quarter turn and reuse local results for distinct outer placements', () => {
  for (const w of [0, 0.5, 1]) {
    const model = value(openModelSource(source, workshopV3, 1, assets(w)))
    const posed = value(poseModel(model.parts, windSample(2)))
    const [a, b] = posed.parts
    assert.equal(a.solid, b.solid)
    assert.equal(posed.deformedPrototypes, 1)
    near(a.solid.vertices[1], [1 - w, w, 0])
    near(a.solid.vertices[2], [-w, 1 - w, 0])
    near(posed.bounds.bound.min, [-w, 0, 0])
    near(posed.bounds.bound.max, [1 - w, Math.max(w, 1 - w), 0])
    near(posed.bounds.copy.min, [5 - w, 1, 3])
    near(posed.bounds.copy.max, [6 - w, 1 + Math.max(w, 1 - w), 3])
    const artifact = value(materializeModel(posed.parts, 2))
    assert.equal(artifact.meshes.length, 1)
    near(artifact.meshes[0].positions.subarray(3, 6), [1 - w, w, 0], 1e-5)
    near(artifact.meshes[0].normals.subarray(0, 3), [0, 0, 1], 1e-5)
    const world = modelWorld(artifact)
    assert.ok(world.meshes[0].tangents!.every(Number.isFinite))
    const restored = value(poseModel(posed.parts, windSample(0)))
    near(restored.parts[0].solid.vertices[1], [1, 0, 0])
    assert.deepEqual(model.parts[0].solid.vertices[1], [1, 0, 0])
  }
})

test('P4-D: pre-placement, offset and fixed rotation cancel through the inverse bind, mirrored UVs stay paired', () => {
  const example = structuredClone(source)
  Object.assign(example.program.compose[1].options, { position: [0, 1, 0] })
  const forward = value(openModelSource(example, workshopV3, 1, assets(1, undefined, 1, Math.PI / 5)))
  near(value(poseModel(forward.parts, windSample(2))).parts[0].solid.vertices[1], [0, 2, 0])
  const original = value(materializeModel(forward.parts, 0)).meshes[0]
  Object.assign(example.program.compose[1].options, { scale: [-1, 1, 1] })
  const mirrored = value(openModelSource(example, workshopV3, 1, assets(1, undefined, 1, Math.PI / 5)))
  const rendered = value(materializeModel(value(poseModel(mirrored.parts, windSample(2))).parts, 0))
  const mesh = rendered.meshes[0]
  near(mesh.normals.subarray(0, 3), [0, 0, 1], 1e-5)
  assert.deepEqual(mesh.vertices, original.vertices.toReversed())
  assert.deepEqual([...mesh.uvs!], [0, 1, 1, 0, 0, 0])
  assert.equal(
    modelWorld(rendered).meshes[0].tangents![3],
    -modelWorld(value(materializeModel(forward.parts, 0))).meshes[0].tangents![3],
  )
})

test('P4-D: invalid inputs are located at the binding, and a stale driver never changes the bind pose', () => {
  const rows = windWeights(triangle, () => 0.5)
  function reject(next: VertexWeights[], code: string) {
    const error = problem(openModelSource(source, workshopV3, 0, assets(0, next)))
    assert.equal(error.code, code)
    assert.deepEqual(error.path.slice(0, 5), ['program', 'compose', 2, 'options', 'weights'])
    assert.equal(typeof error.context.key, 'string')
    return error
  }
  function replace(weight: number, joint = 'Child') {
    return [
      {
        vertex: ['a'],
        influences: [
          { joint: 'Root', weight: 0.5 },
          { joint, weight },
        ],
      },
      ...rows.slice(1),
    ]
  }
  assert.equal(reject(replace(0.6), 'model.weightSum').context.sum, 1.1)
  reject(replace(-0.1), 'model.weight')
  reject(replace(0.5, 'Ghost'), 'model.joint')
  reject(replace(0.5, 'Root'), 'model.duplicateJoint')
  reject(rows.slice(1), 'model.missingWeight')
  reject([...rows, rows[0]], 'model.duplicateKey')
  reject([{ ...rows[0], vertex: ['d'] }, ...rows.slice(1)], 'model.missing')
  const model = value(openModelSource(source, workshopV3, 0, assets(0, replace(0.5000001))))
  assert.equal(problem(poseModel(model.parts, { ...windSample(1), tick: 2 })).code, 'model.stale')
  assert.equal(problem(poseModel(model.parts, { ...windSample(1), drivers: {} })).code, 'model.missing')
  const wrong = assets(1)
  assert.equal(
    problem(
      openModelSource(source, workshopV3, 0, {
        ...wrong,
        weights: { triangleWeights: { version: '1', shape: { ...shape, version: '2' }, rows } },
      }),
    ).code,
    'model.assetVersion',
  )
  const ref = structuredClone(source)
  ref.program.compose.push({ use: 'part.skin@1', options: { ...options, id: 'again', input: 'copy' } })
  assert.equal(openModelSource(ref, workshopV3, 0, assets(1)).ok, false)
})

test('P4-D: reject a valid double-precision triangle that collapses in the display buffer', () => {
  const far = structuredClone(source)
  Object.assign(far.program.compose[1].options, { position: [1e8, 0, 0] })
  const error = problem(openModelSource(far, workshopV3, 1, assets(1)))
  assert.equal(error.code, 'model.precision')
  assert.deepEqual(error.path, ['program', 'compose', 2, 'options', 'faces', 0])
})

test('P4-D: non-finite weights report the source call, vertex and joint without evaluating getters', () => {
  for (const weight of [NaN, Infinity, -Infinity]) {
    const rows = windWeights(triangle, () => 0.5).reverse()
    rows[2] = { ...rows[2], influences: [rows[2].influences[0], { weight, joint: 'Child' }] }
    const error = problem(openModelSource(source, workshopV3, 0, assets(0, rows)))
    assert.equal(error.code, 'model.weight')
    assert.deepEqual(error.path, [
      'program',
      'compose',
      2,
      'options',
      'weights',
      'rows',
      2,
      'influences',
      1,
      'weight',
    ])
    assert.deepEqual(error.context, { key: JSON.stringify(['a']), joint: 'Child' })
  }
  const other = windWeights(triangle, () => 0.5)
  Object.assign(other[0], { metadata: { weight: Infinity } })
  const invalid = problem(openModelSource(source, workshopV3, 0, assets(0, other)))
  assert.equal(invalid.code, 'declaration.value')
  assert.deepEqual(invalid.path.slice(-4), ['rows', 0, 'metadata', 'weight'])
  const rows = windWeights(triangle, () => 0.5)
  let reads = 0
  Object.defineProperty(rows[0].influences[0], 'weight', {
    get() {
      reads++
      return 0.5
    },
  })
  assert.equal(
    problem(openModelSource(source, workshopV3, 0, assets(0, rows))).code,
    'declaration.value',
  )
  assert.equal(reads, 0)
})
