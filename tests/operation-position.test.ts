import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compile,
  execute,
  field,
  fields,
  inputs,
  list,
  lookup,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { value } from './support/operation.js'

test('chunk preserves order, duplicates and a partial tail, including at the largest size', () => {
  const schemas = { cargo: z.array(z.number()) }
  const { cargo } = inputs(schemas)
  for (const size of [1, 2, 3, 4, Number.MAX_SAFE_INTEGER]) {
    const boxes: Operation<number[][]> = c.chunk(cargo, size)
    const plan = value(
      compile(fields({ boxes, unpacked: c.flatMap(boxes, (box) => box) }), { inputs: schemas }),
    )
    for (const data of [[], [3], [3, 1, 3, 5]]) {
      const expected = []
      for (let i = 0; i < data.length; i += size) expected.push(data.slice(i, i + size))
      assert.deepEqual(value(execute(plan, { inputs: { cargo: data } })), {
        boxes: expected,
        unpacked: data,
      })
    }
  }
  for (const n of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => c.chunk(list(), n))
})

test('zip keeps real nulls and aligns only positions present on both sides', () => {
  const schemas = { docks: z.array(z.string()), cargo: z.array(z.number().nullable()) }
  const source = inputs(schemas)
  const pairs: Operation<[string, number | null][]> = c.zip(source.docks, source.cargo)
  const plan = value(compile(pairs, { inputs: schemas }))
  for (const n of [0, 1, 3])
    for (const m of [0, 1, 3]) {
      const docks = ['A', 'B', 'C'].slice(0, n)
      const cargo = [null, 0, 2].slice(0, m)
      const expected = docks.slice(0, m).map((dock, i) => [dock, cargo[i]])
      assert.deepEqual(value(execute(plan, { inputs: { docks, cargo } })), expected)
    }
})

test('position operators evaluate input ports once, left to right, including the unused tail', () => {
  const calls: number[] = []
  const ports = {
    observe: rows.port('query', {}, 1, () => (n: unknown) => {
      calls.push(Number(n))
      return n
    }),
  }
  const watched = (...values: number[]) => c.map(list(...values), (x) => rows.op<number>('observe', x))
  const expression = c.zip(c.chunk(watched(1, 2, 3), 2), watched(4, 5, 6))
  const plan = value(compile(expression, { ports }))
  assert.deepEqual(calls, [])
  assert.deepEqual(value(execute(plan, {})), [
    [[1, 2], 4],
    [[3], 5],
  ])
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6])
})

test('nested position expressions keep both inputs bound to the current warehouse', () => {
  const schemas = { warehouses: z.array(z.object({ name: z.string(), stock: z.array(z.number()) })) }
  const batches = c.map(inputs(schemas).warehouses, (w) =>
    c.zip(c.chunk(lookup(w, 'stock'), 2), list(lookup(w, 'name'), lookup(w, 'name'))),
  )
  const warehouses = [
    { name: 'A', stock: [1, 2, 3] },
    { name: 'B', stock: [4] },
  ]
  assert.deepEqual(
    value(execute(value(compile(batches, { inputs: schemas })), { inputs: { warehouses } })),
    [
      [
        [[1, 2], 'A'],
        [[3], 'A'],
      ],
      [[[4], 'B']],
    ],
  )
})

test('shifting the first tracked row updates all following pairs and groups together', () => {
  const schemas = { fleet: z.array(z.object({ id: z.number() })) }
  const ids = c.map(inputs(schemas).fleet, field<number>('id'))
  const plan = value(
    compile(fields({ groups: c.chunk(ids, 2), pairs: c.zip(ids, list('A', 'B', 'C')) }), {
      inputs: schemas,
    }),
  )
  const table = rows.track([{ id: 1 }, { id: 2 }, { id: 3 }])
  const session = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(session.mode.kind, 'full')
  const heard: unknown[] = []
  session.subscribe((now) => heard.push(now))
  table.commit([{ remove: 1 }, { insert: { id: 1 } }])
  assert.deepEqual(heard, [
    {
      groups: [[2, 3], [1]],
      pairs: [
        [2, 'A'],
        [3, 'B'],
        [1, 'C'],
      ],
    },
  ])
  table.dispose()
})
