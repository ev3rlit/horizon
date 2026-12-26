import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  math,
  type Inputs,
  type Operand,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { problem, value } from './support/operation.js'

const ship = z.object({ id: z.number(), hp: z.number() })
const schemas = { fleet: z.array(ship) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const data = [0, 2, 0, 4, 4, 1].map((hp, id) => ({ id, hp }))

// Observe the compiler's pipeline directly. A port would make the expression observable.
function inspect<I extends Inputs>(expression: Operand, schemas: I) {
  const visits: Record<string, number> = {}
  const visit = (stage: string) => {
    visits[stage] = (visits[stage] ?? 0) + 1
  }
  const settings = { inputs: schemas, [diagnostics]: { visit } }
  const plan = value(compile(expression, settings))
  assert.deepEqual(visits, {})
  return { plan, visits }
}

test('first stops at exactly the first surviving row, or exhausts the table', () => {
  const { plan, visits } = inspect(c.first(living), schemas)
  for (const match of [0, 10000, 19999, -1]) {
    const fleet = Array.from({ length: 20000 }, (_, id) => ({ id, hp: id === match ? 1 : 0 }))
    const before = visits.filter ?? 0
    assert.deepEqual(value(execute(plan, { inputs: { fleet } })), fleet[match] ?? null)
    assert.equal(visits.filter - before, match < 0 ? fleet.length : match + 1)
  }
  const before = visits.filter
  assert.equal(value(execute(plan, { inputs: { fleet: [] } })), null)
  assert.equal(visits.filter, before)
})

test('limit counts survivors and projects only the required values', () => {
  const amounts = c.map(living, hp)
  for (const [size, expected, checked] of [
    [0, [], 0],
    [1, [2], 2],
    [2, [2, 4], 4],
    [99, [2, 4, 4, 1], 6],
  ] as const) {
    const { plan, visits } = inspect(c.limit(amounts, size), schemas)
    assert.deepEqual(value(execute(plan, { inputs: { fleet: data } })), expected)
    assert.equal(visits.filter ?? 0, checked)
    assert.equal(visits.map ?? 0, expected.length)
  }
})

test('some propagates its stopping point through a column comparison', () => {
  const accepted = c.filter(fleet, compare.atLeast(hp, field<number>('id')))
  const { plan, visits } = inspect(c.some(accepted, compare.equals(hp, 4)), schemas)
  assert.equal(value(execute(plan, { inputs: { fleet: data } })), true)
  assert.deepEqual(visits, { filter: 4, some: 3 })
  assert.equal(value(execute(plan, { inputs: { fleet: data.slice(0, 3) } })), false)
  assert.deepEqual(visits, { filter: 7, some: 5 })
})

test('flatMap stops both inner and outer traversal, preserving empty lists and order', () => {
  const nested = { waves: z.array(z.object({ items: z.array(z.array(ship)) })) }
  const { waves } = inputs(nested)
  const groups = c.flatMap(waves, field<z.output<typeof ship>[][]>('items'))
  const ships = c.flatMap(groups, (group) => group)
  const selected = c.filter(ships, compare.above(hp, 0))
  const { plan, visits } = inspect(c.first(selected), nested)
  const batches = [{ items: [[]] }, { items: [data, data] }, { items: [data] }]
  assert.deepEqual(value(execute(plan, { inputs: { waves: batches } })), data[1])
  assert.deepEqual(visits, { flatMap: 4, filter: 2 })
})

test('a matching prefix or zero limit cannot skip validation of the remaining input', () => {
  for (const expr of [c.first(living), c.limit(living, 0), c.some(living, compare.above(hp, 1))]) {
    const { plan, visits } = inspect(expr, schemas)
    const malformed = [data[1], { id: NaN, hp: 3 }]
    const failure = problem(execute(plan, { inputs: { fleet: malformed } }))
    assert.deepEqual([failure.code, failure.path], ['schema.invalid', ['inputs', 'fleet', 1, 'id']])
    assert.deepEqual(visits, {})
  }
})

test('shared full consumers and a stable sort still see the complete source', () => {
  const shared = fields({ first: c.first(living), all: c.sum(living, hp) })
  const plan = value(compile(shared, { inputs: schemas }))
  assert.ok(Object.keys(plan.document.views).length > 0)
  assert.deepEqual(value(execute(plan, { inputs: { fleet: data } })), { first: data[1], all: 11 })
  const sorted = value(compile(c.first(c.sortBy(living, c.desc(hp))), { inputs: schemas }))
  assert.deepEqual(value(execute(sorted, { inputs: { fleet: data } })), data[3])
})

test('dynamic limits preserve validation and evaluated source errors precede invalid limits', () => {
  const dynamic = { ...schemas, size: z.number() }
  const { size } = inputs(dynamic)
  const plan = value(compile(c.limit(living, size), { inputs: dynamic }))
  assert.deepEqual(value(execute(plan, { inputs: { fleet: data, size: 2 } })), [data[1], data[3]])
  for (const size of [-1, 0.5, 2 ** 53]) {
    assert.equal(problem(execute(plan, { inputs: { fleet: data, size } })).message, 'Invalid limit')
  }
  const unsafe = c.map(fleet, math.divide(1, hp))
  for (const limit of [-1, 0, 1]) {
    const plan = value(compile(c.limit(unsafe, limit), { inputs: schemas }))
    const failure = problem(execute(plan, { inputs: { fleet: [data[1], data[0]] } }))
    assert.deepEqual([failure.path, failure.context.rows], [['args', 0, 'by'], [1]])
  }
})

test('an early some match cannot hide an unsafe filter failure', () => {
  const source = c.filter(fleet, compare.above(math.divide(1, hp), 0))
  const plan = value(compile(c.some(source, compare.above(hp, 0)), { inputs: schemas }))
  const failure = problem(execute(plan, { inputs: { fleet: [data[1], data[0]] } }))
  assert.deepEqual(failure.context.rows, [1])
  assert.deepEqual(failure.path.slice(0, 2), ['from', 'by'])
})
