import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection,
  compile,
  execute,
  field,
  fields,
  inputs,
  math,
  vector,
} from '../packages/engine/src/operation/index.js'
import { ok } from '../packages/engine/src/result.js'
import { value, problem } from './support/operation.js'

test('one-shot execution agrees with an independently opened session on values, errors and detached outputs', () => {
  const schemas = { x: z.number(), item: z.unknown() }
  const { x, item } = inputs(schemas)
  const plan = value(
    compile(
      fields({
        distance: vector.length(vector.vec2(x, 4)),
        inverse: math.divide(1, x),
        item,
      }),
      { inputs: schemas },
    ),
  )
  const original = { name: 'pad', coordinates: [3, 4] }
  const expected = { name: 'pad', coordinates: [3, 4] }
  for (const input of [
    { x: 3, item: original },
    { x: 0, item: original },
    { x: 'invalid', item: 1 },
    { item: 1 },
    { x: 1, item: 1, extra: true },
    { x: 1, item: () => Symbol() },
  ]) {
    const context = { inputs: input as never }
    const opened = plan.open(context)
    const result = execute(plan, context)
    if (opened.ok) {
      try {
        assert.deepEqual(result, ok(opened.value.read()))
      } finally {
        opened.value.dispose()
      }
    } else assert.deepEqual(result, opened)
  }
  const answer = value(execute(plan, { inputs: { x: 3, item: original } }))
  original.coordinates[0] = 11
  assert.equal(answer.distance, 5)
  assert.deepEqual(answer.item, expected)
  assert(Object.isFrozen((answer.item as typeof original).coordinates))
})

test('each invocation opens the same ports, checks input and reads the clock in authored order', () => {
  const log: string[] = []
  const schemas = {
    cargo: z.number().transform((n) => {
      log.push('parse')
      return n * 2
    }),
  }
  const { cargo } = inputs(schemas)
  const ports = {
    weigh: rows.port('query', {}, 1, () => {
      log.push('open')
      let calls = 0
      return (n: unknown) => {
        log.push('read')
        return Number(n) + ++calls
      }
    }),
  }
  const plan = value(compile(rows.op<number>('weigh', cargo), { inputs: schemas, ports }))
  const ctx = {
    inputs: {
      cargo: () => {
        log.push('supply')
        return 3
      },
    },
    tick: () => {
      log.push('tick')
      return 7
    },
  }
  for (const current of [plan, { ...plan }, plan]) {
    log.length = 0
    assert.equal(value(execute(current, ctx)), 7)
    assert.deepEqual(log, ['open', 'supply', 'parse', 'tick', 'read'])
    log.length = 0
    assert.deepEqual(problem(execute(current, { ...ctx, inputs: { cargo: 'x' as never } })).path, [
      'inputs',
      'cargo',
    ])
    assert.deepEqual(log, ['open'])
  }
})

test('one-shot table reads release both incremental and full connections', () => {
  const schemas = { stock: z.array(z.object({ id: z.string(), quantity: z.number() })) }
  const { stock } = inputs(schemas)
  const quantity = field<number>('quantity')
  const sum = value(compile(collection.sum(stock, quantity), { inputs: schemas }))
  const list = value(compile(collection.map(stock, quantity), { inputs: schemas }))
  const table = rows.track([{ id: 'jar', quantity: 4 }])
  const ctx = { inputs: { stock: table } }
  assert.equal(value(execute(sum, ctx)), 4)
  assert.deepEqual(value(execute(list, ctx)), [4])
  // An active session would have refused this edit.
  table.commit([{ id: 'jar', patch: { quantity: 'invalid' } }])
  assert.equal(problem(execute(sum, ctx)).path.at(-1), 'quantity')
  table.commit([{ id: 'jar', patch: { quantity: 9 } }])
  assert.equal(value(execute(sum, ctx)), 9)
  table.dispose()
})

test('host plans control their own opening and cleanup even when reading throws', () => {
  const plan = value(compile(math.multiply(3, 4)))
  const log: string[] = []
  const host = {
    ...plan,
    open() {
      log.push('open')
      const session = value(plan.open({}))
      return ok({
        ...session,
        read(): never {
          log.push('read')
          throw Error('host read')
        },
        dispose() {
          session.dispose()
          log.push('dispose')
        },
      })
    },
  }
  assert.throws(() => execute(host, {}), /host read/)
  assert.deepEqual(log, ['open', 'read', 'dispose'])
})
