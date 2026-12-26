import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import { modelSummarySchema } from '../packages/engine/src/review.js'
import {
  compileModelSource,
  inspectModel,
  materializeModel,
  modelDefinitions,
  openModelSession,
  openModelSource,
  pickModelFace,
  selectModelFaces,
  selectedFace,
  workshop,
} from '../packages/engine/src/modeling/index.js'
import { workshopV2 } from '../packages/engine/src/modeling/source.js'
import {
  collection,
  compile,
  fields,
  inputs,
  list,
  lookup,
  math,
} from '../packages/engine/src/operation/index.js'
import { problem, value } from './support/operation.js'

const schema = { sites: z.array(z.json()) }
const identity = value(compile(inputs(schema).sites, { inputs: schema })).document
const repeat = (id: string, input: string, sites: unknown) => ({
  use: 'part.instances@1',
  options: { id, input, operation: identity, bindings: { sites } },
})
const build = (calls: unknown[], outputs = ['grid'], library = workshopV2.name) => {
  const model = armorSource()
  return {
    ...model,
    library,
    program: { version: 1, compose: [...model.program.compose, ...calls] },
    outputs,
  }
}
const at = (name: string, x: number) => ({ site: [name], position: [x, 0, 0] })

test('P2-A: a stored collection expression places one primitive under all 1,024 stable addresses', () => {
  const shape = { stations: z.array(z.object({ name: z.string(), i: z.int(), j: z.int() })) }
  const rows = collection.map(inputs(shape).stations, (s) =>
    fields({
      site: list(lookup(s, 'name')),
      position: list(math.multiply(12, lookup(s, 'i')), 0, math.multiply(8, lookup(s, 'j'))),
    }),
  )
  const operation = value(compile(rows, { inputs: shape })).document
  const stations = Array.from({ length: 1024 }, (_, n) => ({
    name: 'p' + (n % 32) + '_' + Math.floor(n / 32),
    i: n % 32,
    j: Math.floor(n / 32),
  }))
  const source = build([
    {
      use: 'part.instances@1',
      options: { id: 'grid', input: 'plate', operation, bindings: { stations } },
    },
  ])
  const current = value(openModelSource(JSON.parse(JSON.stringify(source)), workshopV2))
  const summary = inspectModel(current)
  assert.deepEqual(modelSummarySchema.parse(summary), summary)
  assert.equal(summary.prototypes, 1)
  assert.equal(summary.instances, 1024)
  assert.deepEqual(summary.parts[1023].placements, [['p31_31']])
  assert.deepEqual(current.parts[1023].matrix.slice(9), [372, 0, 248])
  assert.equal(current.parts[1023].id, JSON.stringify(['grid', ['p31_31']]))
  assert.equal(current.parts[1023].solid, current.parts[0].solid)
  const display = value(materializeModel(current.parts, 12))
  assert.equal(display.meshes.length, 1)
  assert.equal(display.instances.length, 1024)
  assert.equal(
    value(pickModelFace(display, { revision: 12, instance: 'draw1023', triangle: 0 })).part,
    current.parts[1023].id,
  )
  const first = value(
    selectModelFaces(current.parts[0], {
      space: 'local',
      axis: [0, 1, 0],
      minDot: 0.999999,
      expect: 'one',
    }),
  )
  assert.equal(problem(selectedFace(current.parts[1023], first)).code, 'model.selectionOwner')
  stations.reverse()
  const reordered = value(openModelSource(source, workshopV2))
  assert.deepEqual(reordered.parts[0], current.parts.at(-1))
})

test('P2-A: nested copies of an edited solid retain ordered site paths, inherited metadata and local pose', () => {
  const source = build([
    repeat('grid', 'row', [
      { ...at('east', 20), rotation: [0, 0, Math.PI / 2] },
      { ...at('west', 0), scale: [-1, 2, 3] },
    ]),
    repeat('row', 'finish', [at('a/b', 1), { site: ['a', 'b'], position: [3, 0, 0] }]),
  ])
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    const current = value(openModelSource(value(declarationSource(text, format).read()), workshopV2))
    const all = current.parts
    assert.deepEqual(
      all.map((p) => p.placements),
      [
        [['east'], ['a/b']],
        [['east'], ['a', 'b']],
        [['west'], ['a/b']],
        [['west'], ['a', 'b']],
      ],
    )
    assert.equal(new Set(all.map((p) => p.id)).size, 4)
    assert.ok(all.every((p) => p.solid === all[0].solid && p.role === 'mechanical-part'))
    assert.ok(all.every((p) => Object.isFrozen(p.placements![1])))
    assert.deepEqual(
      all.map((p) => p.matrix.slice(9).map((n) => Math.round(n))),
      [
        [20, -5, 0],
        [20, -3, 0],
        [5, 0, 0],
        [3, 0, 0],
      ],
    )
    assert.equal(inspectModel(current).prototypes, 1)
  }
})

test('P2-A: select the second library explicitly, allow empty collections and reject sets in single-part slots', () => {
  const source = build([repeat('grid', 'plate', [])])
  assert.deepEqual(value(openModelSource(source, workshopV2)).parts, [])
  assert.equal(problem(compileModelSource({ ...source, library: workshop.name })).code, 'schema.invalid')
  assert.ok(workshopV2.search('part.instances').some((x) => x.use === 'part.instances@1'))
  const illegal = build(
    [
      repeat('grid', 'plate', [at('a', 0)]),
      { use: 'part.place@1', options: { id: 'single', input: 'grid', position: [0, 0, 0] } },
    ],
    ['single'],
  )
  const rejection = problem(compileModelSource(illegal, workshopV2))
  assert.equal(rejection.code, 'model.output')
  assert.equal(rejection.path.at(-1), 'input')
})

test('P2-A: operation rows, keys, transforms and product limits fail atomically with the authored path', (t) => {
  const config = { version: 2, maxInstances: 3 } as const
  const host = modelDefinitions('kit@2', 'instances-3', {}, config)
  const two = [at('a', 0), at('b', 1)]
  const source = build([repeat('grid', 'plate', two)], ['grid'], host.name)
  const session = value(openModelSession(source, host))
  t.after(() => session.dispose())
  const initial = session.read()
  for (const [sites, code] of [
    [42, 'model.output'],
    [[at('a', 0), at('a', 2)], 'model.duplicateKey'],
    [[at('', 0)], 'schema.invalid'],
    [[{ site: [], position: [0, 0, 0] }], 'schema.invalid'],
    [[{ ...at('a', 0), scale: [0, 1, 1] }], 'model.transform'],
    [[{ ...at('a', 0), rotation: [1, 0] }], 'schema.invalid'],
    [[...two, at('c', 2), at('d', 3)], 'model.limit'],
  ] as const) {
    const issue = problem(
      session.edit({
        document: 'armor',
        revision: 0,
        call: 'grid',
        field: 'bindings',
        value: { sites },
      }),
    )
    assert.equal(issue.code, code)
    assert.deepEqual(issue.path.slice(0, 5), ['program', 'compose', 8, 'options', 'operation'])
    assert.equal(session.read(), initial)
  }
  const nested = build(
    [repeat('inner', 'finish', two), repeat('grid', 'inner', two)],
    ['grid'],
    host.name,
  )
  assert.equal(problem(openModelSource(nested, host)).code, 'model.limit')
  const both = build(
    [repeat('inner', 'finish', two), repeat('grid', 'plate', two)],
    ['grid', 'inner'],
    host.name,
  )
  assert.equal(problem(openModelSource(both, host)).code, 'model.limit')
  assert.equal(
    value(
      session.edit({
        document: 'armor',
        revision: 0,
        call: 'grid',
        field: 'bindings',
        value: { sites: [...two, at('c', 2)] },
      }),
    ).parts.length,
    3,
  )
})
