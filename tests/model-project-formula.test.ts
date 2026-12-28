import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readModelProjectSync, projectDigest } from '../packages/engine/src/authoring.js'
import { attempt } from '../packages/engine/src/result.js'
import { linkFormula } from '../packages/engine/src/modeling/project-formula.js'
import { projectSolid } from '../packages/engine/src/modeling/project-solid.js'
import { problem, value } from './support/operation.js'
const text = (file: string) =>
  readFileSync(
    new URL('../docs/features/procedural-modeling/verification/v5/' + file, import.meta.url),
    'utf8',
  )
const expected = JSON.parse(text('expected.json'))
const packageText = text('axles.model.json')
const src = value(readModelProjectSync({ packageText }))
const op = (op: string, ...args: unknown[]) => ({ op, args })
const mm = (value: number) => ({ value, unit: 'mm' })
const m = (value: number) => ({ value, unit: 'm' })
const expr = (x: unknown) => linkFormula(src, x, [])
test('actual module call lowers to the independently fixed operation and dimension witness', () => {
  const stations = linkFormula(src, src.root.let!.bed, ['let', 'bed'])
  assert.deepEqual(stations.document, expected.stations)
  assert.deepEqual(stations.read(src.root.values), { rear: 1750, tail: 2718 })
  const rear = expr({ get: ['bed', 'rear'] })
  assert.deepEqual(rear.inputs, ['bedLength'])
  assert.equal(rear.unit, 'mm')
  assert.equal(rear.read({ bedLength: 2080 }), 2250)
  assert.equal(problem(attempt(() => rear.read({ bedLength: 1581 }))).code, 'schema.invalid')
  const box = value(
    projectSolid(
      'gauge',
      [{ use: 'shape.box@1', options: { id: 'blank', width: 0.1, height: 0.1, depth: 0.1 } }],
      'blank',
      42,
    ),
  )
  assert.equal(box.mesh.indices.length, 36)
  assert.equal(problem(projectSolid('gauge', [], 'missing', 42)).code, 'schema.invalid')
})
test('a dimension mismatch retains module and caller locations after relocking the mutation', () => {
  const [layout, project] = src.files
  const changed = layout.text.replace('870, unit: mm', '870, unit: rad')
  const mutated = {
    entry: project.path,
    files: [
      { ...layout, text: changed },
      { ...project, text: project.text.replace(projectDigest(layout.text), projectDigest(changed)) },
    ],
  }
  const candidate = value(readModelProjectSync(mutated))
  const issue = problem(attempt(() => linkFormula(candidate, { get: ['bed', 'rear'] }, [])))
  assert.equal(issue.code, 'model.project.unit')
  assert.deepEqual(issue.path, expected.where.source)
  assert.deepEqual(issue.context.span, { ...expected.where, end: { line: 14, column: 80, offset: 381 } })
  assert.deepEqual(issue.context.related, [expected.caller])
})
test('row projections are checked before executing the existing collection operations', () => {
  const reverse = expr(
    op('collection.map', op('collection.range', 0, 3), {
      as: 'i',
      by: op('rows.lookup', { list: [mm(10), mm(20), mm(30)] }, op('math.subtract', 2, { local: 'i' })),
    }),
  )
  assert.deepEqual(reverse.read({}), [30, 20, 10])
  assert.ok(reverse.accepts({ list: 'length.mm', max: 3 }))
  assert.equal(
    problem(attempt(() => expr(op('collection.range', 0, 1000001)))).code,
    'model.project.limit',
  )
  assert.equal(problem(attempt(() => expr(op('host.read', 0)))).code, 'model.project.external')
  assert.equal(problem(attempt(() => expr(op('math.add', 1, mm(1))))).code, 'model.project.unit')
  assert.equal(problem(attempt(() => expr(op('math.add', 1)))).code, 'model.project.type')
  assert.equal(
    problem(attempt(() => linkFormula(src, { ref: 'a' }, [], { a: { ref: 'b' }, b: { ref: 'a' } })))
      .code,
    'model.project.cycle',
  )
})
test('project scope slots use row types, exact arguments, selection and ordered sample coordinates', () => {
  const row = expr({ list: [{ fields: { width: mm(80) } }, { fields: { width: mm(90) } }] })
  const settings = { args: { length: expr({ input: 'bedLength' }) }, locals: { r: row } }
  const sum = linkFormula(
    src,
    op('math.add', { input: 'length' }, op('rows.lookup', { local: 'r' }, 'width')),
    [],
    {},
    settings,
  )
  assert.deepEqual(sum.inputs, ['bedLength'])
  assert.equal(sum.read({ bedLength: 1580 }, { length: 1580, r: { width: 80 } }), 1660)
  const point = linkFormula(
    src,
    op(
      'vector.vec3',
      op('math.multiply', { local: 'u' }, m(2)),
      m(0),
      op('math.multiply', { local: 'v' }, m(3)),
    ),
    [],
    {},
    { locals: { u: 'u', v: 'v' } },
  )
  assert.deepEqual(point.read({}, { u: -0.5, v: 1.5 }), [-1, 0, 4.5])
  assert.deepEqual(point.read({}, { u: 0.5, v: 0.25 }), [1, 0, 0.75])
  const quality = { quality: { preview: 4, detail: 16 } }
  assert.equal(linkFormula(src, quality, [], {}, { preview: true }).read({}), 4)
  assert.equal(expr(quality).read({}), 16)
})
test('geometry uses world metres and can be transformed by standard operations', () => {
  const shape = expr(
    op(
      'geometry.transform',
      op('geometry.box', op('vector.vec3', m(1), m(2), m(3))),
      op('transform.rotateX', { value: 0, unit: 'rad' }),
    ),
  )
  assert.equal(shape.type, 'geometry')
  assert.ok(shape.read({}).positions.length > 0)
  assert.equal(problem(attempt(() => expr(op('geometry.box', mm(1))))).code, 'model.project.unit')
  const height = expr(op('math.ceil', { convert: { value: 22, unit: 'in' }, to: 'mm' }))
  assert.equal(height.read({}), 559)
})
