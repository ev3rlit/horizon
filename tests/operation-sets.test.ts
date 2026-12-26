import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compile,
  execute,
  fields,
  inputs,
  list,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { mulberry, problem, value } from './support/operation.js'

const operators = [c.union, c.intersection, c.difference] as const
const scalar = z.union([z.number(), z.string(), z.boolean(), z.null()])
const schemas = { left: z.array(scalar), right: z.array(scalar) }
const { left, right } = inputs(schemas)
const plan = value(
  compile(
    fields({
      union: c.union(left, right),
      intersection: c.intersection(left, right),
      difference: c.difference(left, right),
    }),
    { inputs: schemas },
  ),
)

test('scalar sets distinguish types, keep first appearances and preserve surviving duplicates', () => {
  const union: Operation<(string | number)[]> = c.union(list('1'), list(1))
  assert.deepEqual(value(execute(value(compile(union)), {})), ['1', 1])
  const inputs = { left: ['B', -0, null, 'B', '0', false, 0, 'C'], right: ['C', 0, 'C', null, 1] }
  assert.deepEqual(value(execute(plan, { inputs })), {
    union: ['B', 0, null, '0', false, 'C', 1],
    intersection: [0, null, 'C'],
    difference: ['B', 'B', '0', false],
  })
})

test('seed 73: duplicate-heavy membership and empty or identical operands match ordered array filters', () => {
  const random = mulberry(73)
  const pool = [1, '1', false, 'A', 0, null, true]
  const sample = () =>
    Array.from({ length: Math.floor(random() * 18) }, () => pool[Math.floor(random() * pool.length)])
  for (let i = 0; i < 120; i++) {
    const a = sample(),
      b = i % 5 === 0 ? a : i % 5 === 1 ? [] : sample()
    const unique = (items: typeof a) => items.filter((x, j) => items.indexOf(x) === j)
    const actual = value(execute(plan, { inputs: { left: a, right: b } }))
    assert.deepEqual(
      actual,
      {
        union: unique([...a, ...b]),
        intersection: unique(a).filter((x) => b.includes(x)),
        difference: a.filter((x) => !b.includes(x)),
      },
      'sample ' + i,
    )
  }
})

test('a match or empty opposite input cannot conceal a non-scalar key', () => {
  const untyped = { a: z.array(z.any()), b: z.array(z.any()) }
  const source = inputs(untyped)
  const invalid = [1, { id: 17 }]
  for (const op of operators) {
    const checked = value(compile(op(source.a, source.b), { inputs: untyped }))
    for (const inputs of [
      { a: [], b: invalid },
      { a: [1], b: invalid },
      { a: invalid, b: [] },
    ]) {
      const error = problem(execute(checked, { inputs }))
      assert.ok(error.path.includes(inputs.a === invalid ? 'left' : 'right'))
      assert.deepEqual(error.cause?.path, ['metrics', 'result', 1])
      assert.match(error.message ?? '', /scalar/i)
    }
  }
})

test('each membership operation reads both operand expressions once in left-to-right order', () => {
  const calls: number[] = []
  const ports = {
    observe: rows.port('query', {}, 1, () => (x: unknown) => {
      calls.push(Number(x))
      return x
    }),
  }
  const source = (...ns: number[]) => c.map(list(...ns), (n) => rows.op<number>('observe', n))
  for (const op of operators) {
    calls.length = 0
    const query = value(compile(op(source(3, 1, 3), source(1, 2)), { ports }))
    assert.deepEqual(calls, [])
    value(execute(query, {}))
    assert.deepEqual(calls, [3, 1, 3, 1, 2])
  }
})
