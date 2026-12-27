import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import { modelSummarySchema, reviewer } from '../packages/engine/src/review.js'
import {
  compileModelSource,
  defineFeature,
  inspectModel,
  materializeModel,
  modelDefinitions,
  openModelSource,
  pickModelFace,
  selectedFace,
  workshop,
} from '../packages/engine/src/modeling/index.js'
import { workshopV2 } from '../packages/engine/src/modeling/source.js'
import { problem, value } from './support/operation.js'

const capKey = ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]]
const up = ['plate', 'face', '+Y']
const set = (id: string, input: string, faces: object, name: string, value: string) => ({
  use: 'faces.attribute@1',
  options: { id, input, faces, name, value },
})
function panel(steps: unknown[], output = 'outer', base = armorSource()) {
  return {
    ...base,
    library: workshopV2.name,
    program: { version: 1, compose: [...base.program.compose, ...steps] },
    outputs: [output, 'starboard'],
  }
}

test('P2-C: role and material follow the selected cap across formats, queries, review and display', () => {
  assert.deepEqual(workshop.search('faces.attribute'), [])
  assert.deepEqual(
    workshopV2.search('faces.attribute').map((f) => f.use),
    ['faces.attribute@1'],
  )
  assert.match(JSON.stringify(workshopV2.catalog()), /faces\.attribute@1/)
  const source = panel([
    set('cover', 'finish', { keys: [capKey] }, 'role', 'cover'),
    set('outer', 'cover', { from: 'cover', output: 'faces' }, 'material', 'paint'),
  ])
  source.program.compose.reverse()
  assert.equal(problem(compileModelSource(source)).code, 'model.library')
  assert.equal(problem(compileModelSource({ ...source, library: workshop.name })).code, 'schema.invalid')
  const p1 = value(openModelSource(armorSource()))
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    const current = value(openModelSource(value(declarationSource(text, format).read()), workshopV2))
    const [port, other] = current.parts
    assert.deepEqual(other, p1.parts[1])
    assert.equal(port.role, 'mechanical-part')
    assert.deepEqual(port.solid.vertices, p1.parts[0].solid.vertices)
    const find = (call: string) => current.selections.find((s) => s.call === call)!.selection
    const cap = value(selectedFace(port, find('outer')))
    assert.deepEqual(cap.key, capKey)
    assert.deepEqual(cap.uv, find('cover').faces[0].uv)
    assert.equal(find('cover').faces[0].material, undefined)
    assert.equal(problem(selectedFace(port, find('cover'))).code, 'model.selectionOwner')
    assert.equal(cap.material, 'paint')
    assert.equal(cap.role, 'cover')
    assert.equal(find('outer').area, find('cover').area)
    assert.deepEqual(
      ['rim', 'wall', 'bevel'].map((role) => port.solid.faces.filter((f) => f.role === role).length),
      [4, 4, 20],
    )
    const summary = inspectModel(current)
    const checked = reviewer().validate({ name: 'panel.' + format, format, text })
    assert.ok(checked.ok)
    assert.deepEqual(modelSummarySchema.parse(checked.model), summary)
    assert.deepEqual(
      summary.parts[0].faceAttributes!.find((f) => f.role === 'cover'),
      { key: capKey, role: 'cover', material: 'paint' },
    )
    const display = value(materializeModel(current.parts, 17))
    const target = display.instances.find((i) => i.material === 'paint')!
    for (const triangle of [0, 1])
      assert.deepEqual(value(pickModelFace(display, { revision: 17, instance: target.id, triangle })), {
        part: 'port',
        face: capKey,
        role: 'cover',
        material: 'paint',
      })
  }
})

test('P2-C: a fixed set must be present exactly once and a selection belongs to its producer', () => {
  const attempt = (faces: object) =>
    problem(openModelSource(panel([set('outer', 'finish', faces, 'role', 'cover')]), workshopV2))
  assert.equal(attempt({ keys: [] }).code, 'schema.invalid')
  const duplicate = attempt({ keys: [capKey, capKey] })
  assert.equal(duplicate.code, 'model.duplicateKey')
  assert.deepEqual(duplicate.path.slice(-3), ['faces', 'keys', 1])
  assert.equal(attempt({ keys: [capKey, up] }).code, 'model.missing')
  assert.equal(attempt({ from: 'lift', output: 'cap' }).code, 'model.selectionOwner')
  assert.equal(attempt({ from: 'lift', output: 'unknown' }).code, 'model.output')
  const noFaces = panel([
    {
      use: 'faces.facing@1',
      options: {
        id: 'empty',
        input: 'finish',
        axis: [1, 2, 3],
        space: 'local',
        minDot: 1,
        expect: 'many',
      },
    },
    set('outer', 'finish', { from: 'empty', output: 'faces' }, 'role', 'cover'),
  ])
  assert.equal(problem(openModelSource(noFaces, workshopV2)).code, 'model.missing')
  const walls = value(
    openModelSource(
      panel([set('outer', 'lift', { from: 'lift', output: 'sides' }, 'material', 'metal')]),
      workshopV2,
    ),
  )
  const sides = walls.selections.at(-1)!.selection.faces
  assert.equal(sides.length, 4)
  assert.ok(sides.every((f) => f.material === 'metal' && f.role === 'wall'))
})

test('P2-C: face outputs compose with edits, preserving the parent UV and class while walls use projected metres', () => {
  const raw = panel(
    [
      set('cover', 'port', { from: 'roof', output: 'faces' }, 'role', 'cover'),
      set('coat', 'cover', { from: 'cover', output: 'faces' }, 'material', 'paint'),
      {
        use: 'face.extrude@1',
        options: { id: 'outer', input: 'coat', faces: { from: 'coat', output: 'faces' }, distance: 0.5 },
      },
    ],
    'outer',
    armorSource('query'),
  )
  const current = value(openModelSource(raw, workshopV2))
  const cap = current.selections.find((s) => s.output === 'cap')!.selection.faces[0]
  assert.equal(cap.role, 'cover')
  assert.equal(cap.material, 'paint')
  assert.deepEqual(cap.uv, current.selections[0].selection.faces[0].uv)
  const sides = current.selections.find((s) => s.output === 'sides')!.selection.faces
  assert.ok(sides.every((f) => f.role === 'wall' && f.material === 'paint' && f.uv[2][1] === 0.5))
  const bad = panel(
    [
      set('partial', 'port', { keys: [up] }, 'material', 'paint'),
      {
        use: 'edge.bevel@1',
        options: {
          id: 'outer',
          input: 'partial',
          edges: 'all',
          distance: 0.2,
          segments: 1,
          junction: 'triangle',
        },
      },
    ],
    'outer',
    armorSource('query'),
  )
  assert.equal(problem(openModelSource(bad, workshopV2)).code, 'model.materialConflict')
})

test('P2-C: fixed face keys inside a trusted recipe resolve in the local call scope', () => {
  const recipe = defineFeature(z.strictObject({ id: z.string() }), ({ id }) => [
    { use: 'shape.box@1', options: { id: 'plate', width: 2, height: 1, depth: 1 } },
    set(id, 'plate', { keys: [up] }, 'role', 'roof'),
  ])
  const kit = modelDefinitions('kit@2', 'kit-release-2', { 'kit.roof@1': recipe }, { version: 2 })
  const source = {
    ...armorSource(),
    library: kit.name,
    program: {
      version: 1,
      compose: ['left', 'right'].map((id) => ({ use: 'kit.roof@1', options: { id } })),
    },
    outputs: ['left', 'right'],
  }
  const model = value(openModelSource(source, kit))
  assert.deepEqual(
    model.selections.map((s) => s.selection.faces[0].key),
    [
      ['left.plate', 'face', '+Y'],
      ['right.plate', 'face', '+Y'],
    ],
  )
})
