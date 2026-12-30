import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import {
  materialPrimitives as functions,
  materialPalette as palette,
  createMaterialGraph,
  materialSource,
  createGraphEvaluator,
  bakeMaterial,
  restoreMaterial,
  defineMaterial,
  point,
  field,
  mask,
  surface,
  sampleMaterial,
  displaceMaterialMesh,
  materialMeshAttributes,
} from '@everlight/rendering/material'

import { fields, evaluateField, surfaces } from '@everlight/rendering/features'

// Build with public exports only. Run from the repository root with node --import tsx.
function unwrap(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const grid = { width: 4, height: 4, extentM: [0.04, 0.04] }
const editor = createMaterialGraph({ functions, palette, finish: 'plate' })
unwrap(
  editor.apply([
    { op: 'add', use: 'surface@1', as: 'plate' },
    { op: 'add', use: 'pigment@1', as: 'coat' },
    { op: 'add', use: 'cells@1', as: 'grain' },
    { op: 'connect', as: 'coat', input: 'mask', from: { ref: 'grain', port: 'random' } },
    { op: 'connect', as: 'plate', input: 'color', from: { ref: 'coat' } },
  ]),
)
const original = unwrap(editor.inspect('plate', undefined, grid))
unwrap(editor.apply({ op: 'extract', use: 'coating@1', as: 'finish', calls: ['grain', 'coat'] }))
assert.deepEqual(unwrap(editor.inspect('plate', undefined, grid)), original)
const file = editor.save()
const reloaded = createMaterialGraph({ functions, palette, source: JSON.stringify(file) })
const snapshot = reloaded.read()
const finish = file.source.program.compose.find((c) => c.use === 'finish@1').options
const library = materialSource({ functions, definitions: file.definitions })
const plan = unwrap(library.resolve(finish))
const tile = createGraphEvaluator().sample(plan, grid)
const plate = defineMaterial('plate', plan.surface)
assert.deepEqual(tile, original)
assert.deepEqual(unwrap(reloaded.inspect('plate', undefined, grid)), original)
assert.equal(snapshot.digest, editor.read().digest)
assert.deepEqual(plan.origins, snapshot.plan.origins)
const trace = reloaded.trace('finish')
assert.deepEqual(trace.channels, ['color'])
const bad = unwrap(reloaded.apply({ op: 'set', as: 'plate', input: 'roughness', value: 2 }))
assert.equal(bad.valid, false)
assert.equal(bad.plan, snapshot.plan)
assert.equal(unwrap(reloaded.undo()).digest, snapshot.digest)
const doc = render.define('authored', plate)
const restored = render.parse(render.serialize(doc))
assert.equal(render.hash(restored), render.hash(doc))
const stored = restored.materials[0].graph.steps
assert.equal(stored.length, plan.steps.length)
assert.equal(stored.filter((step) => step.op === 'material.expression@1').length, 11)
const graph = {
  digest: snapshot.digest,
  grid,
  matches: { extracted: true, reopened: true, resolved: true, documentRoundTrip: true },
  trace,
  origins: plan.origins.map(({ path, call, use, channels, ports }) => ({
    path,
    call,
    use,
    channels,
    ports,
  })),
  operations: plan.steps.map((op, i) => [op.op, stored[i].op]),
  invalidEdit: {
    code: bad.issues[0].code,
    path: bad.issues[0].path,
    originalKept: bad.lastGoodDigest === snapshot.digest,
  },
}

// Hits with identical XY but different Z distinguish a planar sampler from a world-position input.
const roughnessAt = (at = point.world()) =>
  surface.of({ roughness: field.remap(field.coordinate('z', at), [-1, 1]) })
const zTest = roughnessAt()
const z = evaluateField(fields.coordinate('z'))
const footprintM = 0.0005
const positions = [-0.5, 0, 0.5].map((zM) => {
  const worldZ = z(0, 0, zM)
  const expected = (zM + 1) / 2
  const xy = sampleMaterial(zTest, [0, 0], footprintM).roughness
  const shifted = roughnessAt(point.warp(point.world(), [0, 0, zM]))
  const explicitZ = sampleMaterial(shifted, [0, 0], footprintM).roughness
  assert.equal(worldZ, zM)
  assert.equal(xy, 0.5)
  assert.equal(explicitZ, expected)
  return { worldZ, expected, xy, explicitZ }
})

const inputs = { 'survey.front': 0.35 }
const control = surface.of({ roughness: field.input('survey.front') })
const scalar = sampleMaterial(control, [0, 0], footprintM, inputs).roughness
const baked = restoreMaterial(bakeMaterial(control, { ...grid, inputs }), 0).roughness
assert.equal(scalar, 0.35)
assert.ok(Math.abs(baked - scalar) < 1e-6)
function unsupported(fn) {
  try {
    fn()
  } catch (error) {
    assert.equal(error.data?.code, 'render.material.unsupported')
    return error.data
  }
  assert.fail('Recheck the CPU support boundary')
}
const rejected = [mask.curvature(0.02), field.slot('survey.front')].map((input) => {
  const skin = surface.of({ roughness: input })
  const record = defineMaterial('test', skin).graph.steps.find(
    (s) => s.params.derives || s.params.uses?.includes('survey.front'),
  )
  assert.ok(record)
  return {
    record,
    point: unsupported(() => sampleMaterial(skin, [0, 0], footprintM, inputs)),
    grid: unsupported(() => bakeMaterial(skin, { ...grid, inputs })),
  }
})

// A one-metre square has its largest depression between the four original vertices.
const x = field.coordinate('x'),
  y = field.coordinate('y')
const wear = field.clamp(
  field.subtract(1, field.multiply(4, field.add(field.multiply(x, x), field.multiply(y, y)))),
)
const eroded = surface.displace(surface.of({ roughness: 0.5 }), field.invert(wear), {
  gain: 0,
  amplitudeM: 0.002,
  datumM: -0.002,
})
const erosion = defineMaterial('eroded', eroded)
const center = sampleMaterial(eroded, [0, 0], footprintM)
const plane = (refined) => {
  const points = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ]
  if (refined) points.push([0, 0])
  const mesh = {
    id: refined ? 'detailed' : 'coarse',
    positions: new Float32Array(points.flatMap(([x, y]) => [x, y, 0])),
    normals: new Float32Array(points.flatMap(() => [0, 0, 1])),
    indices: new Uint32Array(refined ? [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4] : [0, 1, 2, 0, 2, 3]),
  }
  const attrs = materialMeshAttributes(mesh)
  const heights = points.map((p) => sampleMaterial(eroded, p, footprintM))
  const moved = displaceMaterialMesh(
    mesh,
    heights.map((h) => h.relief),
    center.depth,
  )
  assert.deepEqual(mesh.indices, moved.indices)
  assert.ok(heights.every((h) => h.depth === center.depth))
  assert.ok(mesh.positions.every((v, i) => i % 3 !== 2 || v === 0))
  const zM = Array.from(moved.positions.filter((_, i) => i % 3 === 2))
  const centerM = refined ? zM[4] : (zM[0] + zM[2]) / 2
  return {
    triangles: [mesh.indices.length / 3, moved.indices.length / 3],
    boundary: [...attrs.boundary],
    zM,
    centerM,
  }
}
const offset = surfaces().implementations[0].slots.find((s) => s.id === 'material.offset')
const displacement = {
  signedHeightM: center.heightM - center.depth / 2,
  moduleSlots: erosion.modules.map((m) => m.fills),
  fallback: offset.fallback,
  coarse: plane(false),
  withCenterVertex: plane(true),
}
assert.deepEqual(displacement.moduleSlots, ['material.surface'])
assert.equal(displacement.coarse.centerM, 0)
assert.equal(displacement.signedHeightM, -0.004)
assert.ok(Math.abs(displacement.withCenterVertex.centerM + 0.004) < 1e-9)
console.log(
  JSON.stringify({ graph, footprintM, positions, scalar, baked, rejected, displacement }, null, 2),
)
