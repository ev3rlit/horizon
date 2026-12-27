import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  applyModelRequests,
  compileModelSource,
  evaluateModel,
  evaluateModelCandidate,
  inspectModel,
  inspectModelArguments,
  materializeModel,
  modelSurfaceAddress,
  resolveModelSurface,
  repickModelFace,
  modelDefinitions,
  modelWorkshop,
  offsetSurface,
  openModelSource,
  proposeModelEdit,
  surfaceNetworkSchema,
  surfaceNetworkSolid,
  surfaceOffsetSchema,
  workshopV3,
  workshopV4,
  type ModelSource,
  type SurfaceNetwork,
} from '../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../packages/engine/src/result.js'
const raw = readFileSync(
  new URL(
    '../docs/features/procedural-modeling/verification/v3/design/joint.source.json',
    import.meta.url,
  ),
  'utf8',
)
function example() {
  const doc: ModelSource = JSON.parse(raw)
  const network = surfaceNetworkSchema.parse(doc.program.compose[0].options),
    offset = surfaceOffsetSchema.parse(doc.program.compose[1].options)
  doc.program.compose[0].options = network
  doc.program.compose[1].options = offset
  return { doc, network, offset }
}
function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, 'model.' + code)
  return r.error
}
test('V0.1: v1 document opts into workshop 4 for editor, CLI, and application recipes', () => {
  const { doc } = example()
  assert.deepEqual(parse(stringify(doc)), doc)
  assert.equal(modelWorkshop(doc), workshopV4)
  assert.equal(workshopV4.contentId, 'everlight.modeling/4')
  assert.equal(workshopV4.search('surface.').filter((x) => x.use.startsWith('surface.')).length, 2)
  assert.ok(JSON.stringify(workshopV4.catalog()).includes('surface.network@1'))
  failure(compileModelSource(doc, workshopV3), 'library')
  assert.equal(compileModelSource({ ...doc, library: workshopV3.name }, workshopV3).ok, false)
  const custom = modelDefinitions('coach@1', 'pin4', {}, { version: 4 })
  const model = value(openModelSource({ ...doc, library: custom.name }, custom))
  assert.equal(inspectModel(model).parts[0].volume, null)
})
test('V0.2: reversed edges and the twelve millimetre edit agree with both analytic surfaces', () => {
  const { doc } = example()
  const plan = value(compileModelSource(doc, workshopV4))
  for (const preview of [true, false]) {
    const model = value(evaluateModel(plan, undefined, { preview }))
    const solid = model.parts[0].solid
    const n = preview ? 4 : 8
    assert.deepEqual([solid.vertices.length, solid.faces.length], preview ? [45, 64] : [153, 256])
    assert.equal(solid.vertices.filter((v) => v[0] === 0).length, n + 1)
    for (const face of solid.faces) {
      const chart = face.chart!
      assert.equal(chart.source, 'flared')
      face.vertices.forEach((k, i) => {
        const [u, v] = chart.parameters[i],
          q = 1 - u
        const [x, y, z] = solid.vertices[k]
        const left = chart.patch === 'left'
        assert.ok(Math.abs(x - (left ? -q - 0.012 * q ** 3 : q)) < 1e-12)
        assert.ok(Math.abs(y - (left ? v : 1 - v)) < 1e-12)
        assert.ok(Math.abs(z - ((q * q) / 2 + 0.05 * y * y)) < 1e-12)
        if (!q) {
          const normal = face.cornerNormals![i]
          assert.ok(Math.abs(normal[1] / normal[2] + y * 0.1) < 1e-12)
        }
      })
    }
    const mesh = value(materializeModel(model.parts, 2)).meshes[0]
    assert.equal(mesh.charts?.length, solid.faces.length)
    assert.equal(mesh.charts?.at(-1)?.patch, 'right')
    assert.notDeepEqual(mesh.charts?.[0]?.parameters, solid.faces[0].uv)
  }
})
test('V0.2: offsets can be composed and a reused network accepts a new local change', () => {
  const { doc, network, offset } = example()
  const a = offsetSurface(network, offset)
  const b = offsetSurface(a, { ...offset, id: 'wide', input: 'flared' })
  assert.equal(network.points.a00[0], -1)
  assert.equal(b.points.a00[0], -1.024)
  assert.deepEqual(b.points.seam0, network.points.seam0)
  const first = value(evaluateModelCandidate(value(compileModelSource(doc, workshopV4))))
  const scope = { id: 'session', generation: 1 }
  const item = inspectModelArguments(first.model, 'panel').find((x) => x.field === 'delta')!
  assert.equal(item.unit, 'm')
  const request = proposeModelEdit(first.model.plan, scope, item, [-0.024, 0, 0])
  const next = value(applyModelRequests(first.model, { scope }, [request], workshopV4)).model
  const candidate = value(first.next(next.plan))
  assert.deepEqual(
    candidate.trace.map((x) => x.action),
    ['reuse', 'evaluate', 'evaluate'],
  )
  assert.deepEqual(candidate.model.parts, next.parts)
  assert.deepEqual(candidate.model.parts[0].solid, surfaceNetworkSolid({ ...b, id: 'flared' }))
})
test('V0.2: reject reversed ownership, bad subdivisions and keys before evaluating geometry', () => {
  function invalid(code: string, change: (net: SurfaceNetwork) => void) {
    const { doc, network } = example()
    change(network)
    const error = failure(compileModelSource(doc, workshopV4), code)
    assert.deepEqual(error.path.slice(0, 4), ['program', 'compose', 0, 'options'])
  }
  invalid('seamOrder', (n) => {
    n.seams[0].reverse = false
  })
  invalid('seamOrder', (n) => {
    n.points.copy = [0, 0, 0.00006]
    n.patches[1].net[3][3] = 'copy'
  })
  invalid('seamOwner', (n) => n.seams.push({ ...n.seams[0], id: 'duplicate' }))
  invalid('missing', (n) => {
    n.patches[0].net[0][2] = 'gone'
  })
  invalid('duplicateId', (n) => {
    n.patches[1].id = 'left'
  })
  invalid('segments', (n) => {
    n.patches[0].segments = [3, 4]
  })
  invalid('uv', (n) => {
    n.patches[0].uv = [1, 0, 1, 1]
  })
  invalid('limit', (n) => {
    n.patches[0].segments = [256, 256]
  })
  const { doc, offset } = example()
  offset.weights = { gone: 1 }
  failure(compileModelSource(doc, workshopV4), 'missing')
  offset.weights = {}
  failure(compileModelSource(doc, workshopV4), 'missing')
  offset.weights = { a00: 1 }
  offset.input = 'placed'
  doc.program.compose.push({
    use: 'part.place@1',
    options: { id: 'placed', input: 'skin', position: [0, 0, 0] },
  })
  failure(compileModelSource(doc, workshopV4), 'output')
  offset.input = 'skin'
  doc.program.compose.push({
    use: 'edge.bevel@1',
    options: {
      id: 'bad',
      input: 'placed',
      distance: 0.005,
      edges: 'all',
      junction: 'triangle',
      segments: 1,
    },
  })
  failure(compileModelSource(doc, workshopV4), 'surfaceInput')
})
test('V0.3: derivative failure precedes smoothing and crease shading preserves discontinuity', () => {
  for (const [key, delta, level] of [
    ['b20', 0.002, 'G1'],
    ['b10', 0.01, 'G2'],
  ] as const) {
    const { doc, network } = example()
    network.points[key][2] += delta
    const e = failure(openModelSource(doc, workshopV4), 'continuity')
    assert.equal(e.context.failed, level)
    assert.equal(e.context.t, 0)
    assert.equal(e.context.seam, 'crown')
    assert.deepEqual(e.path, ['program', 'compose', 0, 'options', 'seams', 0])
    network.seams[0].continuity = 'crease'
    const solid = surfaceNetworkSolid(network)
    if (level === 'G1') {
      const index = solid.vertices.findIndex((p) => p.every((x) => x === 0))
      const faces = solid.faces.filter((f) => f.vertices.includes(index))
      assert.equal(new Set(faces.map((f) => f.cornerNormals![f.vertices.indexOf(index)][0])).size, 2)
    }
  }
  const { doc, network } = example()
  network.seams[0].continuity = 'crease'
  network.points.a10 = [...network.points.a00]
  failure(openModelSource(doc, workshopV4), 'derivative')
})

test('V0.4: a diagonal resolves by chart coordinates and survives resampling but a material seam or tied owner cannot be edited', () => {
  const { doc, network, offset } = example()
  offset.delta = [0, 0, 0]
  network.patches[1].material = 'trim'
  const start = value(openModelSource(doc, workshopV4))
  const artifact = value(materializeModel(start.parts, 2))
  const ray = {
    origin: [-0.4375, 0.5625, 3],
    direction: [0, 0, -1],
    instance: 'draw0',
    revision: 2,
  } as const
  const hit = value(repickModelFace(artifact, ray))
  assert.deepEqual(hit.surface, { source: 'flared', patch: 'left', parameter: [0.5625, 0.5625] })
  const address = value(modelSurfaceAddress(start, hit))
  network.patches[0].segments = [16, 16]
  const next = value(openModelSource(doc, workshopV4, 1))
  assert.equal(value(resolveModelSurface(next, address)).faces.length, 6)
  const detail = value(materializeModel(next.parts, 3))
  assert.deepEqual(value(repickModelFace(detail, { ...ray, revision: 3 })).surface, hit.surface)
  failure(resolveModelSurface(next, { ...address, patch: 'unknown' }), 'selectionOwner')
  failure(resolveModelSurface(next, { ...address, part: 'other' }), 'selectionOwner')
  failure(resolveModelSurface(next, { ...address, definition: 'foreign' }), 'selectionOwner')
  const seam = value(repickModelFace(artifact, { ...ray, origin: [0, 0.125, 3] }))
  assert.equal(seam.face, undefined)
  failure(modelSurfaceAddress(start, seam), 'selectionOwner')
  const duplicate = value(materializeModel([...start.parts, { ...start.parts[0], id: 'duplicate' }], 2))
  assert.equal(value(repickModelFace(duplicate, ray)).face, undefined)
})
