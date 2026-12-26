import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compile,
  execute,
  field,
  fields,
  inputs,
  lookup,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), lane: z.string() })) }
type Ship = z.output<typeof schemas.fleet>[number]
const { fleet } = inputs(schemas)
const byLane: Operation<Partial<Record<string, Ship>>> = c.keyBy(fleet, field<string>('lane'))
const plan = value(compile(byLane, { inputs: schemas }))
const first = { id: 1, lane: 'north' }
const last = { id: 2, lane: 'north' }

test('keyBy and explicit entries persist the same dynamic keys and support downstream lookups', () => {
  const expanded = c.fromEntries(
    c.map(fleet, (ship) => fields({ key: lookup(ship, 'lane'), value: ship })),
  )
  const builder = c.keyBy(fleet, (ship) => lookup(ship, 'lane'))
  for (const expression of [expanded, builder]) {
    assert.deepEqual(value(compile(expression, { inputs: schemas })).document, plan.document)
  }
  const binding = { inputs: { fleet: [first, last] } }
  for (const doc of [JSON.parse(JSON.stringify(plan.document)), parse(stringify(plan.document))]) {
    const restored = value(compile(doc, { inputs: schemas }))
    assert.deepEqual(restored.document, plan.document)
    assert.deepEqual(value(execute(restored, binding)), { north: last })
  }
  const selected = value(compile(lookup(byLane, 'north'), { inputs: schemas }))
  assert.deepEqual(value(execute(selected, binding)), last)
  const empty = { inputs: { fleet: [] } }
  assert.deepEqual(value(execute(plan, empty)), {})
  assert.match(problem(execute(selected, empty)).message ?? '', /Missing field or key north/)
})

test('the last matching row changes with removal, reinsertion and relocation in just one world', () => {
  const a = rows.track([first, last])
  const b = rows.track([first])
  const left = value(plan.open({ inputs: { fleet: a } }))
  const right = value(plan.open({ inputs: { fleet: b } }))
  const heard: unknown[] = []
  left.subscribe((now) => heard.push(now))
  const initial = left.read()
  assert.deepEqual(initial, { north: last })
  assert.ok(Object.isFrozen(initial) && Object.isFrozen(initial.north))
  assert.notEqual(initial.north, last)
  a.commit([{ remove: 2 }])
  a.commit([{ insert: last }])
  a.commit([{ id: 2, patch: { lane: 'south' } }])
  assert.deepEqual(heard, [
    { north: first },
    { north: last },
    { north: first, south: { ...last, lane: 'south' } },
  ])
  assert.deepEqual(initial, { north: last })
  assert.deepEqual(right.read(), { north: first })
  assert.throws(() => a.commit([{ id: 2, patch: { lane: '__proto__' } }]))
  assert.equal(a.revision, 3)
  assert.deepEqual(left.read(), heard[2])
  assert.equal(heard.length, 3)
  a.dispose()
  assert.equal(problem(left.refresh()).code, 'operation.closed')
  b.commit([{ insert: last }])
  assert.deepEqual(right.read(), { north: last })
  b.dispose()
})

test('fromEntries handles prototype names as own data only and leaves numeric-looking keys intact', () => {
  const schema = { prices: z.array(z.object({ key: z.string(), value: z.number() })) }
  const prices: Operation<Partial<Record<string, number>>> = c.fromEntries(inputs(schema).prices)
  const selected = value(
    compile(fields({ prices, quote: lookup(prices, 'constructor') }), { inputs: schema }),
  )
  const entries = [
    { key: 'constructor', value: 3 },
    { key: 'toString', value: 8 },
    { key: '01', value: 1 },
    { key: '1', value: 2 },
  ]
  assert.deepEqual(value(execute(selected, { inputs: { prices: entries } })), {
    prices: { constructor: 3, toString: 8, '01': 1, '1': 2 },
    quote: 3,
  })
  assert.match(
    problem(execute(selected, { inputs: { prices: [] } })).message ?? '',
    /Missing field or key constructor/,
  )
})

test('fromEntries rejects missing, non-string and forbidden keys even in an untyped source', () => {
  const schema = { entries: z.array(z.any()) }
  const dictionary = value(compile(c.fromEntries(inputs(schema).entries), { inputs: schema }))
  for (const bad of [
    { value: 2 },
    { key: 1, value: 2 },
    { key: null, value: 2 },
    { key: '__proto__', value: 2 },
    { key: 'x' },
  ]) {
    const result = execute(dictionary, { inputs: { entries: [{ key: 'x', value: 1 }, bad] } })
    const error = problem(result)
    assert.equal(error.code, 'records.entry')
    assert.deepEqual(error.context.rows, [1])
    assert.equal(error.context.column, Object.hasOwn(bad, 'value') ? 'key' : 'value')
  }
})
