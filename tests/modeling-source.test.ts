import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import { defineFeature } from '../packages/engine/src/composition/dsl.js'
import {
  compileModelSource,
  modelDefinitions,
  modelOptionPath,
  workshop,
} from '../packages/engine/src/modeling/source.js'
import { problem, value } from './support/operation.js'

test('P0-A: preserve source order, and resolve dependencies and spans by ID in either syntax', () => {
  assert.deepEqual(
    workshop.search('box width').map((x) => x.use),
    ['shape.box@1'],
  )
  assert.match(JSON.stringify(workshop.catalog()), /part\.place@1/)
  for (const format of ['json', 'yaml'] as const) {
    const input = armorSource('query', 8)
    input.program.compose.reverse()
    const text = value(declarationWriter(format)(input))
    const doc = declarationSource(text, format)
    const plan = value(compileModelSource(value(doc.read())))
    const path = modelOptionPath(plan, 'plate', 'width')
    assert.deepEqual(path, ['program', 'compose', 3, 'options', 'width'])
    const token = value(doc.span(path))
    assert.equal(text.slice(token.start.offset, token.end.offset), '8')
    assert.equal(plan.calls[0].step.options.id, 'plate')
    assert.deepEqual(plan.source, input)
    assert.ok(Object.isFrozen(plan.source.program.compose[3].options))
    assert.equal(plan.contentId, workshop.contentId)
  }
})

test('P0-A: reject unsupported versions, duplicate, unknown, cyclic and non-shape references at the authored path', () => {
  const source = armorSource('query')
  const revise = (i: number, patch: object) => {
    const copy = structuredClone(source)
    Object.assign(copy.program.compose[i].options, patch)
    return problem(compileModelSource(copy))
  }
  assert.equal(problem(compileModelSource({ ...source, version: 2 })).path[0], 'version')
  assert.equal(problem(compileModelSource({ ...source, library: 'workshop@2' })).code, 'model.library')
  const duplicate = revise(1, { id: 'starboard' })
  assert.equal(duplicate.code, 'model.duplicateId')
  assert.deepEqual(duplicate.path, ['program', 'compose', 2, 'options', 'id'])
  assert.deepEqual(duplicate.context.previousPath, ['program', 'compose', 1, 'options', 'id'])
  const edited = armorSource()
  edited.program.compose[3].options.input = 'lift'
  const cycle = problem(compileModelSource(edited))
  assert.equal(cycle.code, 'model.cycle')
  assert.deepEqual(cycle.context.cycle, ['trim', 'lift', 'border', 'trim'])
  assert.equal(revise(1, { input: 'gone' }).code, 'model.missing')
  assert.equal(revise(1, { input: 'roof' }).code, 'model.cycle')
  assert.equal(revise(2, { input: 'roof' }).code, 'model.output')
  assert.equal(
    problem(compileModelSource({ ...source, outputs: ['port', 'port'] })).code,
    'model.duplicateOutput',
  )
  source.program.compose[0].use = 'shape.box@2'
  assert.deepEqual(problem(compileModelSource(source)).path, ['program', 'compose', 0, 'use'])
  source.program.compose.reverse()
  assert.deepEqual(problem(compileModelSource(source)).path, ['program', 'compose', 3, 'use'])
})

test('P0-A: the host pins a recipe and local names are scoped per call', () => {
  const definitions = modelDefinitions('kit@1', 'kit-release-1', {
    'kit.panel@1': defineFeature(z.strictObject({ id: z.string() }), ({ id }) => [
      { use: 'part.place@1', options: { id, input: 'body', position: [0, 0, 0] } },
      { use: 'shape.box@1', options: { id: 'body', width: 2, height: 1, depth: 3 } },
    ]),
  })
  const source = {
    ...armorSource('query'),
    library: definitions.name,
    program: { version: 1, compose: ['a', 'b'].map((id) => ({ use: 'kit.panel@1', options: { id } })) },
    outputs: ['a', 'b'],
  }
  assert.equal(problem(compileModelSource(source)).code, 'model.library')
  assert.deepEqual(
    value(compileModelSource(source, definitions)).calls.map(({ step }) => step.options.id),
    ['a.body', 'a', 'b.body', 'b'],
  )
})
