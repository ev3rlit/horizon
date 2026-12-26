import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  lambda,
  list,
  logic,
  lookup,
  math,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { value, problem } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const alive = compare.above(hp, 0)
const data = [
  { id: 'a', hp: 2 },
  { id: 'b', hp: 0 },
  { id: 'c', hp: 3 },
]
const link = <T>(expr: Operation<T>) => value(compile(expr, { inputs: schemas }))

test('project emits the same named columns as map and rows.project, including constants', () => {
  const columns = {
    ship: field<string>('id'),
    health: hp,
    info: fields({ ready: alive, zero: 0, one: 1 }),
    twice: math.multiply(hp, 2),
  }
  const cards: Operation<
    {
      ship: string
      health: number
      info: { ready: boolean; zero: number; one: number }
      twice: number
    }[]
  > = c.project(fleet, columns)
  const plan = link(cards)
  assert.deepEqual(plan.document, link(c.map(fleet, fields(columns))).document)
  assert.deepEqual(
    plan.document,
    value(compile(rows.pipe(fleet, rows.project(columns)), { inputs: schemas })).document,
  )
  assert.deepEqual(value(execute(plan, { inputs: { fleet: data.slice(0, 1) } })), [
    { ship: 'a', health: 2, info: { ready: true, zero: 0, one: 1 }, twice: 4 },
  ])
  assert.deepEqual(value(execute(plan, { inputs: { fleet: [] } })), [])
  assert.equal(
    problem(compile(c.project(fleet, { missing: field('typo') }), { inputs: schemas })).code,
    'records.field',
  )
})
test('every negates a resolved expression, builder or lambda with its own row in scope', () => {
  const byField = c.every(fleet, alive)
  assert.deepEqual(link(byField).document, link(logic.not(c.some(fleet, logic.not(alive)))).document)
  const byBuilder = c.every(fleet, (ship) => compare.above(lookup(ship, 'hp'), 0))
  const positive = lambda(['n'], ({ n }) => compare.above(n, 0))
  const byLambda = c.every(c.map(fleet, hp), positive)
  const plan = link(list(byField, byBuilder, byLambda, c.some(fleet, alive)))
  assert.deepEqual(value(execute(plan, { inputs: { fleet: [] } })), [true, true, true, false])
  assert.deepEqual(value(execute(plan, { inputs: { fleet: data } })), [false, false, false, true])
  const best = c.filter(fleet, (x) =>
    c.every(fleet, (y) => compare.atLeast(lookup(x, 'hp'), lookup(y, 'hp'))),
  )
  assert.deepEqual(value(execute(link(best), { inputs: { fleet: data } })), [data[2]])
})
test('every stops testing on a false result but never skips required upstream reads', () => {
  const calls: number[] = []
  const ports = {
    check: rows.port('query', {}, 1, () => (n: unknown) => {
      calls.push(Number(n))
      return n
    }),
  }
  const seen = rows.op<number>('check', hp)
  for (const [expr, expected] of [
    [c.every(fleet, compare.above(seen, 0)), [2, 0]],
    [c.every(c.map(fleet, seen), (n) => compare.above(n, 0)), [2, 0, 3]],
  ] as const) {
    calls.length = 0
    const plan = value(compile(expr, { inputs: schemas, ports }))
    assert.equal(value(execute(plan, { inputs: { fleet: data } })), false)
    assert.deepEqual(calls, expected)
  }
  const inverse = c.map(fleet, math.divide(1, hp))
  const fail = problem(
    execute(link(c.every(inverse, (n) => compare.above(n, 10))), { inputs: { fleet: data } }),
  )
  assert.deepEqual(fail.context.rows, [1])
})
