import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { armorSource, checkArmorLift } from '../examples/procedural-modeling/armor.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import {
  compileModelSource,
  defineFeature,
  selectModelFaces,
  editModelSource,
  modelDefinitions,
  openModelSource,
  solidVolume,
  selectedFace,
  materializeModel,
  pickModelFace,
  type EvaluatedModel,
} from '../packages/engine/src/modeling/index.js'
import { value, problem } from './support/operation.js'

const key = ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]]
function edit(model: EvaluatedModel, call: string, field: string, next: unknown) {
  return editModelSource(model, {
    document: 'armor',
    revision: model.plan.revision,
    call,
    field,
    value: next,
  })
}
const cap = (model: EvaluatedModel) => model.selections.find((s) => s.output === 'cap')!.selection
test('P1-B: a local edit, common width edit and undo survive both formats and reversed calls', () => {
  const raw = armorSource('edited', 8)
  raw.program.compose.reverse()
  const start = value(openModelSource(raw))
  const changed = value(edit(start, 'plate', 'width', 10))
  const lowered = value(edit(changed, 'lift', 'distance', 0.3))
  for (const m of [start, changed, lowered]) {
    assert.deepEqual(cap(m).faces[0].key, key)
    assert.deepEqual(
      m.parts.map((p) => p.role),
      ['mechanical-part', undefined],
    )
    assert.deepEqual(
      m.parts.map((p) => p.matrix[9]),
      [-6, 6],
    )
    assert.deepEqual(
      m.selections.map((s) => [s.output, s.selection.faces.length]),
      [
        ['faces', 1],
        ['inner', 1],
        ['rim', 4],
        ['cap', 1],
        ['sides', 4],
      ],
    )
  }
  assert.equal(solidVolume(start.parts[1].solid), 192)
  assert.equal(solidVolume(changed.parts[1].solid), 240)
  assert.deepEqual(changed.parts[1], lowered.parts[1])
  assert.equal(Math.max(...lowered.parts[0].solid.vertices.map((p) => p[1])), 2.3)
  assert.equal(Math.max(...changed.parts[0].solid.vertices.map((p) => p[1])), 2.5)
  const undone = value(edit(lowered, 'lift', 'distance', 0.5))
  assert.deepEqual(undone.parts, changed.parts)
  assert.deepEqual(undone.plan.source, changed.plan.source)
  assert.equal(problem(selectedFace(cap(undone).owner, cap(changed))).code, 'model.selectionOwner')
  for (const format of ['json', 'yaml'] as const) {
    const saved = value(declarationWriter(format)(changed.plan.source))
    const input = value(declarationSource(saved, format).read())
    const reopened = value(openModelSource(input))
    assert.deepEqual(reopened.parts, changed.parts)
    const artifact = value(materializeModel(reopened.parts, 7))
    const instance = artifact.instances.find((x) => x.part === 'port')!
    const triangle = instance.mesh.faces.findIndex((f) => JSON.stringify(f) === JSON.stringify(key))
    assert.deepEqual(
      value(pickModelFace(artifact, { instance: instance.id, triangle, revision: 7 })).face,
      key,
    )
    assert.equal(
      problem(pickModelFace(artifact, { instance: instance.id, triangle, revision: 8 })).code,
      'model.staleDisplay',
    )
  }
})
test('P1-B: an installed user recipe composes ordinary model calls with private names', () => {
  const definitions = modelDefinitions('project@1', 'factory-1', {
    'project.lid@1': defineFeature(z.strictObject({ id: z.string(), width: z.number() }), ({ width }) =>
      armorSource('edited', width).program.compose.filter((x) => x.options.id !== 'starboard'),
    ),
  })
  const input = {
    ...armorSource(),
    library: definitions.name,
    outputs: ['finish'],
    program: { version: 1, compose: [{ use: 'project.lid@1', options: { id: 'finish', width: 10 } }] },
  }
  const panel = value(openModelSource(input, definitions))
  const model = value(openModelSource(armorSource()))
  assert.deepEqual(panel.parts[0].solid.vertices, model.parts[0].solid.vertices)
  assert.deepEqual(
    panel.parts[0].solid.faces.map((f) => f.uv),
    model.parts[0].solid.faces.map((f) => f.uv),
  )
  assert.deepEqual(cap(panel).faces[0].key, [
    'finish.lift',
    'cap',
    ['finish.border', 'inner', ['finish.plate', 'face', '+Y']],
  ])
})
test('P1-C: selection ownership, ambiguity, replacement, disappearance and collapse leave a valid model intact', () => {
  const m = value(openModelSource(armorSource()))
  const before = JSON.stringify(m)
  for (const [call, field, next, code] of [
    ['border', 'input', 'starboard', 'selectionOwner'],
    ['roof', 'axis', [1, 0, 0], 'retargeted'],
    ['roof', 'axis', [1, 1, 2], 'missing'],
    ['roof', 'minDot', 0.6, 'ambiguous'],
    ['lift', 'faces', { from: 'border', output: 'rim' }, 'ambiguous'],
    ['lift', 'faces', { from: 'roof', output: 'faces' }, 'selectionOwner'],
    ['lift', 'faces', { from: 'border', output: 'unknown' }, 'output'],
    ['border', 'distance', 2.8, 'collapsedFace'],
  ] as const) {
    const error = problem(edit(m, call, field, next))
    assert.equal(error.code, 'model.' + code)
    assert.equal(
      error.path[2],
      m.plan.source.program.compose.findIndex((c) => c.options.id === call),
    )
  }
  assert.equal(JSON.stringify(m), before)
})

test('P1-C: the old roof splits into five candidates and the lid requires the inner output', () => {
  const input = armorSource()
  const model = value(openModelSource(input))
  assert.equal(checkArmorLift(model.plan), undefined)
  const split = model.selections.find((s) => s.output === 'inner')!.selection.owner
  const up = { axis: [0, 1, 0], space: 'local', minDot: 0.999999 } as const
  const all = value(selectModelFaces(split, { ...up, expect: 'many' }))
  assert.equal(all.faces.length, 5)
  assert.ok(Math.abs(all.area - 9.6 * 5.6) < 1e-6)
  const pinned = selectModelFaces(split, { ...up, expect: 'one', pin: ['plate', 'face', '+Y'] })
  assert.equal(problem(pinned).code, 'model.ambiguous')

  input.program.compose.reverse()
  const index = input.program.compose.findIndex((c) => c.options.id === 'lift')
  input.program.compose[index].options.faces!.output = 'rim'
  const plan = value(compileModelSource(input))
  assert.deepEqual(checkArmorLift(plan), {
    code: 'armor.innerOnly',
    path: ['program', 'compose', index, 'options', 'faces', 'output'],
    expected: { from: 'border', output: 'inner' },
    actual: { from: 'border', output: 'rim' },
  })
})
