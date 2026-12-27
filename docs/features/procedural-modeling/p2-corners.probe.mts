// node --import tsx --test docs/features/procedural-modeling/p2-corners.probe.mts
// Same P2-01 fixture as d093cdfd. P2 now carries face roles through display and picking.
import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../../../examples/procedural-modeling/armor.ts'
import { industrialCrate } from '../../../examples/procedural-modeling/crate.ts'
import {
  inspectTopology,
  materializeModel,
  openModelSource,
  pickModelFace,
  type SolidPart,
  type SolidFace,
} from '../../../packages/engine/src/modeling/index.ts'
import type { Result } from '../../../packages/engine/src/result.ts'
import { modelWorld } from '../../../packages/rendering/src/host/index.ts'

function value<T>(result: Result<T>) {
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error))
  return result.value
}

function near(actual: ArrayLike<number>, expected: number[]) {
  assert.equal(actual.length, expected.length)
  expected.forEach((x, i) => assert.ok(Math.abs(actual[i] - x) < 1e-6, String(actual)))
}

const port = industrialCrate(10).find((p) => p.id === 'port')!
const capOf = (part: SolidPart) =>
  part.solid.faces.find((f) => f.key[0] === 'lift' && f.key[1] === 'cap')!
const cap = capOf(port)
const side = port.solid.faces.find(
  (f) => f.key[1] === 'sides' && f.vertices.every((i) => port.solid.vertices[i][0] > 0),
)!

// P1 authors a part role. Only this probe labels two faces of the evaluated Solid.
function withFaces(change: (face: SolidFace) => SolidFace) {
  return { ...port, solid: { ...port.solid, faces: port.solid.faces.map(change) } }
}
const panel = withFaces((f) =>
  f === cap
    ? { ...f, role: 'cover', material: 'paint' }
    : f === side
      ? { ...f, role: 'wall', material: 'metal' }
      : f,
)

test('P2-C: a B01 vertex has two samples, with distinct UVs, normals, tangents and material slots', (t) => {
  const { vertices, corners, faces } = inspectTopology(panel.solid)
  const vertex = cap.vertices.find((i) => side.vertices.includes(i) && vertices[i].position[2] > 0)!
  near(vertices[vertex].position, [4.6, 2.5, 2.6])
  assert.equal(panel.role, 'mechanical-part')
  const artifact = value(materializeModel([panel], 0))
  const world = modelWorld(artifact, {
    paint: ({ material }) => ({ program: 'standard', metallic: material === 'metal' ? 1 : 0 }),
  })
  for (const [role, material, uv, normal, tangent] of [
    ['cover', 'paint', [0.96, 1 / 15], [0, 1, 0], [1, 0, 0, -1]],
    ['wall', 'metal', [0, 0.5], [1, 0, 0], [0, 0, -1, -1]],
  ] as const) {
    const corner = corners.find((c) => c.vertex === vertex && faces[c.face].role === role)!
    near(corner.uv, [...uv])
    const draw = artifact.instances.find((i) => i.material === material)!
    const mesh = world.meshes.find((m) => m.id === draw.mesh.id)!
    const instance = world.instances.find((i) => i.id === draw.id)!
    const surface = world.surfaces.find((s) => s.id === instance.surface)!
    assert.equal(surface.metallic, role === 'wall' ? 1 : 0)
    const v = draw.mesh.vertices.findIndex(
      (key) => JSON.stringify(key) === JSON.stringify(vertices[vertex].key),
    )
    assert.ok(v >= 0)
    const triangle = Math.floor(mesh.indices.indexOf(v) / 3)
    const pick = value(pickModelFace(artifact, { instance: draw.id, revision: 0, triangle }))
    assert.deepEqual(pick, { part: 'port', face: faces[corner.face].key, material, role })
    near(mesh.positions.subarray(v * 3, v * 3 + 3), [4.6, 2.5, 2.6])
    near(mesh.uvs!.subarray(v * 2, v * 2 + 2), [...uv])
    near(mesh.normals.subarray(v * 3, v * 3 + 3), [...normal])
    assert.equal(draw.mesh.tangents, undefined)
    near(mesh.tangents!.subarray(v * 4, v * 4 + 4), [...tangent])
    t.diagnostic(JSON.stringify({ role, material, uv: corner.uv, normal, tangent }))
  }
})

test('P2-C: role-only edits survive picking and missing UVs fail before shading', (t) => {
  const original = value(materializeModel([panel], 0))
  const changed = {
    ...panel,
    solid: {
      ...panel.solid,
      faces: panel.solid.faces.map((f) => (f.role === 'cover' ? { ...f, role: 'replacement' } : f)),
    },
  }
  assert.notDeepEqual(changed, panel)
  const edited = value(materializeModel([changed], 0))
  const draw = original.instances.find((i) => i.material === 'paint')!
  for (const triangle of draw.mesh.faces.keys()) {
    const hit = { instance: draw.id, revision: 0, triangle }
    const before = value(pickModelFace(original, hit))
    assert.equal(before.role, 'cover')
    assert.deepEqual(value(pickModelFace(edited, hit)), { ...before, role: 'replacement' })
  }
  assert.deepEqual(
    edited.meshes.map((m) => m.faces),
    original.meshes.map((m) => m.faces),
  )
  assert.deepEqual(edited.losses, [])
  assert.deepEqual(original.losses, [])
  const bad = withFaces((f) => (f === side ? { ...f, uv: f.uv.slice(1) } : f))
  const result = materializeModel([bad], 0)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'model.uv')
  assert.deepEqual(result.error.path, ['faces', port.solid.faces.indexOf(side), 'uv'])
  t.diagnostic(
    JSON.stringify({ losses: original.losses, missingUV: result.error.code, path: result.error.path }),
  )
})

test('P2-C: equal cap keys do not imply equal UV coverage or a coarse-level pick', (t) => {
  // Two independent P1 sources, not an existing LOD chain. Compare only these rectangular UV domains.
  const low = capOf(value(openModelSource(armorSource('reference'))).parts[0])
  assert.deepEqual(low.key, cap.key)
  const hiU = cap.uv.map(([u]) => u),
    hiV = cap.uv.map(([, v]) => v)
  near(
    [Math.min(...hiU), Math.max(...hiU), Math.min(...hiV), Math.max(...hiV)],
    [0.04, 0.96, 1 / 15, 14 / 15],
  )
  const samples = [[0.5, 0.5], low.uv.find(([u, v]) => u > 0.5 && v < 0.5)!]
  near(samples[1], [0.98, 1 / 30])
  const outside = samples.filter(
    ([u, v]) =>
      u < Math.min(...hiU) || u > Math.max(...hiU) || v < Math.min(...hiV) || v > Math.max(...hiV),
  )
  assert.deepEqual(outside, [samples[1]])
  const artifact = value(materializeModel([port], 0))
  assert.deepEqual(artifact.losses, [])
  const draw = artifact.instances[0]
  const triangle = draw.mesh.faces.findIndex((key) => key[1] === 'cap')
  const hit = { instance: draw.id, revision: 0, triangle }
  assert.deepEqual(value(pickModelFace(artifact, hit)).face, cap.key)
  const coarse = pickModelFace(artifact, { ...hit, level: 1 })
  assert.ok(!coarse.ok)
  assert.equal(coarse.error.code, 'model.selectionLevel')
  t.diagnostic(
    JSON.stringify({ face: cap.key, samples, outsideHighUV: outside.length, coarse: coarse.error.code }),
  )
})
