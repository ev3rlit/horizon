import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileModelProject } from '../packages/engine/src/modeling/project-plan'
import { projectDigest, readModelProjectSync } from '../packages/engine/src/modeling/project-source'
import { value, problem } from './support/operation'

const mm = (value: number) => ({ value, unit: 'mm' })
const op = (op: string, ...args: unknown[]) => ({ op, args })
const xyz = (...args: unknown[]) => op('vector.vec3', ...args)
const base = { size: 300, count: 2 }
const box = {
  solid: {
    output: 'blank',
    compose: [{ use: 'shape.box@1', options: { id: 'blank', width: 0.2, height: 0.1, depth: 0.3 } }],
  },
}
const group = (sites: unknown, prototype: unknown = box) => ({
  id: 'beam',
  title: 'Beam',
  sites,
  prototype,
})
const control = (type: string, min: number, max: number, n: number) => ({
  type,
  label: 'Control',
  min,
  max,
  step: 1,
  default: n,
})
function fixture(assembly: unknown, layout?: unknown, inputs?: unknown) {
  const text = JSON.stringify({
    kind: 'modeling.module',
    version: 1,
    id: 'layout',
    functions: { offset: layout },
  })
  const root = {
    kind: 'modeling.project',
    version: 1,
    id: 'rack',
    library: 'workshop@4',
    seed: 1,
    lock: {
      vocabulary: 'modeling.standard@1',
      definitions: 'everlight.modeling/4',
      modules: layout ? { 'layout.json': projectDigest(text) } : {},
    },
    imports: layout ? { layout: 'layout.json' } : {},
    inputs: { size: control('length.mm', 200, 500, 300), count: control('integer', 1, 3, 2) },
    values: base,
    let: {
      stations: { list: ['A', 'B', 'C'] },
      ...(!!layout && { dims: { call: 'layout.offset', with: inputs } }),
    },
    groups: [assembly],
  }
  return value(
    readModelProjectSync({
      entry: 'main.json',
      files: [
        { path: 'main.json', text: JSON.stringify(root) },
        ...(layout ? [{ path: 'layout.json', text }] : []),
      ],
    }),
  )
}
const n = { local: 'i' }
const sites = (overrides = {}) =>
  op('collection.map', op('collection.range', 0, { input: 'count' }), {
    as: 'i',
    by: {
      fields: {
        site: { list: [op('rows.lookup', { ref: 'stations' }, n)] },
        position: xyz(mm(0), mm(0), op('math.multiply', { input: 'size' }, n)),
        unit: 'mm',
        scale: xyz(-1, 1, 1),
        ...overrides,
      },
    },
  })
test('dynamic sites retain prototype identity and structured addresses across count and offset changes', () => {
  const plan = value(compileModelProject(fixture(group(sites()))))
  const first = value(plan.evaluate(base, false))
  const next = value(plan.evaluate({ size: 410, count: 3 }, false, first))
  assert.deepEqual(
    first.artifact.instances.map((i) => i.matrix[11]),
    [0, 0.3],
  )
  assert.deepEqual(
    next.artifact.instances.map((i) => i.matrix[11]),
    [0, 0.41, 0.82],
  )
  assert.equal(next.artifact.meshes[0], first.artifact.meshes[0])
  assert.deepEqual(
    [...next.addresses.values()].map((p) => JSON.parse(p[1])),
    [['A'], ['B'], ['C']],
  )
  for (const i of next.artifact.instances) {
    assert.equal(i.matrix[0], -1)
    assert.deepEqual(next.parts.get(i.id)?.inputs, ['count', 'size'])
  }
})
test('computed sites reject collisions, invalid transforms, invalid units and exhausted Cartesian budgets', () => {
  for (const [patch, error] of [
    [{ site: { list: ['duplicate'] } }, 'model.duplicateKey'],
    [{ scale: xyz(1, 0, 1) }, 'model.transform'],
    [{ scale: xyz(mm(1), mm(1), mm(1)) }, 'model.project.unit'],
    [{ unit: 'm' }, 'model.project.unit'],
  ] as const) {
    const plan = value(compileModelProject(fixture(group(sites(patch)))))
    assert.equal(problem(plan.evaluate(base, false)).code, error)
  }
  const source = fixture(group(sites(), { groups: [group(sites())] }))
  const plan = value(compileModelProject(source, { instances: 4 }))
  assert.equal(value(plan.evaluate(base, false)).artifact.instances.length, 4)
  assert.equal(
    problem(value(compileModelProject(source, { instances: 3 })).evaluate(base, false)).code,
    'model.project.limit',
  )
})
test('serialized operation bindings evaluate typed expressions and keep raw controls separate from layout results', () => {
  const layout = {
    inputs: { offset: 'length.mm' },
    returns: { record: { size: 'length.mm' } },
    result: {
      operation: {
        kind: 'operation',
        version: 1,
        views: { station: { read: 'input.offset' } },
        value: { fields: { size: { view: 'station', input: { read: 'input' } } } },
      },
    },
  }
  const assembly = group([
    { site: ['offset'], position: [0, 0, { get: ['dims', 'size'] }], unit: 'mm' },
    { site: ['raw'], position: [0, 0, { input: 'size' }], unit: 'mm' },
  ])
  const offset = op('math.multiply', { input: 'size' }, { input: 'count' })
  const plan = value(compileModelProject(fixture(assembly, layout, { offset })))
  const model = value(plan.evaluate(base, false))
  assert.deepEqual(
    model.artifact.instances.map((i) => i.matrix[11]),
    [0.6, 0.3],
  )
  assert.deepEqual(
    [...model.parts.values()].map((p) => p.inputs),
    [['count', 'size'], ['size']],
  )
  assert.equal(
    problem(compileModelProject(fixture(assembly, layout, { offset: { value: 1, unit: 'm' } }))).code,
    'model.project.unit',
  )
})
