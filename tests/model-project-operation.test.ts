import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkOperation } from '../packages/engine/src/modeling/project-operation.js'
import { projectLimits } from '../packages/engine/src/modeling/project-source.js'
import { attempt } from '../packages/engine/src/result.js'
import { type Document } from '../packages/engine/src/operation/index.js'
import type { Value } from '../packages/engine/src/composition/record-language.js'
import { problem } from './support/operation.js'
const doc = (value: Value, views: Record<string, Value> = {}): Document => ({
  kind: 'operation',
  version: 1,
  value,
  views,
})
const range = (n: Value): Value => ({ op: 'range', args: [0, n] })
const execute = (document: Document, types = {}, rows = 12) =>
  linkOperation(document, types, { ...projectLimits, rows })

test('literal, input and nested rows are reserved before a serialized operation executes', () => {
  const rows: number[] = []
  const debit = (n: { rows: number }) => rows.push(n.rows)
  assert.deepEqual(
    execute(doc(range(12)))({}, debit),
    Array.from({ length: 12 }, (_, i) => i),
  )
  assert.deepEqual(rows, [12])
  assert.equal(problem(attempt(() => execute(doc(range(13))))).code, 'model.project.limit')
  const row = range({ read: 'input.size' })
  const plan = execute(doc({ select: 'map', from: row, as: 'i', by: { read: 'i' } }), {
    size: 'integer',
  })
  assert.deepEqual(plan({ size: 6 }, debit), [0, 1, 2, 3, 4, 5])
  assert.equal(problem(attempt(() => plan({ size: 7 }, debit))).code, 'model.project.limit')
  assert.deepEqual(rows, [12, 12])
  const nested = execute(doc({ select: 'flatMap', from: row, as: 'i', by: range(2) }), {
    size: 'integer',
  })
  assert.deepEqual(nested({ size: 2 }, debit), [0, 1, 0, 1])
  assert.equal(problem(attempt(() => nested({ size: 3 }, debit))).code, 'model.project.limit')
  assert.deepEqual(rows, [12, 12, 10])
})
test('only pure declared inputs and bounded query kernels cross the operation boundary', () => {
  for (const document of [
    doc({ read: 'tick' }),
    doc({ read: 'seed' }),
    doc({ op: 'arbitrary_port', args: [] }),
    doc(0, { never: { op: 'model_geometry_sphere', args: [1, 64] } }),
  ])
    assert.equal(problem(attempt(() => execute(document))).code, 'model.project.external')
  assert.equal(
    problem(attempt(() => execute(doc(range({ op: 'add', args: [1, 2] }))))).code,
    'model.project.limit',
  )
  assert.equal(
    problem(
      attempt(() => execute(doc({ read: 'input.f' }), { f: { record: { x: 'number' }, extra: true } })),
    ).code,
    'model.project.type',
  )
  const query = execute(doc({ op: 'lookup', args: [{ read: 'input.bed' }, 'length'] }), {
    bed: { record: { length: 'length.mm' } },
  })
  assert.equal(query({ bed: { length: 1580 } }), 1580)
  assert.equal(
    problem(attempt(() => query({ bed: { length: 1580, alien: true } }))).code,
    'schema.invalid',
  )
  assert.equal(
    problem(attempt(() => query({ bed: { length: 1580 }, never: true }))).code,
    'schema.invalid',
  )
  let read = 0
  assert.equal(
    problem(
      attempt(() =>
        query({
          get bed() {
            read++
            return { length: 1580 }
          },
        }),
      ),
    ).code,
    'declaration.value',
  )
  assert.equal(read, 0)
})
