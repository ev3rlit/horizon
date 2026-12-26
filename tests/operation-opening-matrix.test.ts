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
  math,
} from '../packages/engine/src/operation/index.js'
import { diagnostics, type Inspection } from '../packages/engine/src/operation/optimizer.js'
import { problem, value } from './support/operation.js'

const schemas = { stock: z.array(z.object({ sku: z.number(), units: z.number() })) }
const { stock } = inputs(schemas)
const units = field<number>('units')
const available = c.filter(stock, compare.above(units, 0))
const totals = fields({
  n: c.count(available),
  total: c.sum(available, units),
  low: c.min(available, units),
  high: c.max(available, units),
  mean: c.avg(available, units),
})
const summary = c.summarize(available, {
  n: c.count,
  total: (g) => c.sum(g, units),
  low: (g) => c.min(g, units),
  high: (g) => c.max(g, units),
  mean: (g) => c.avg(g, units),
})
const reference = {
  omitMembers: false,
  fixedKeys: false,
  directRow: false,
  shareInitial: false,
  skipInitialFields: false,
}
type Item = { sku: number; units: number }

// The largest possible total here is 5,000,050,000, exactly representable.
function manual(data: Item[]) {
  let n = 0,
    total = 0,
    low = Infinity,
    high = -Infinity
  for (const { units } of data)
    if (units > 0) {
      n++
      total += units
      low = Math.min(low, units)
      high = Math.max(high, units)
    }
  return { n, total, low: n ? low : null, high: n ? high : null, mean: n ? total / n : null }
}

for (const size of [0, 1, 1_000, 20_000, 100_000]) {
  test('warehouse opening matches both declarations and the saved control at ' + size + ' rows', () => {
    const plans = [totals, summary].map((expr) => {
      const plan = value(compile(expr, { inputs: schemas }))
      const options = { inputs: schemas, [diagnostics]: { opening: reference } }
      const control = value(compile(JSON.parse(JSON.stringify(plan.document)), options))
      assert.deepEqual(control.document, plan.document)
      assert.deepEqual(control.explain(), plan.explain())
      return [plan, control]
    })
    // 73 is coprime with the table sizes. Scatter the survivors across the table.
    const counts = new Set([0, 10, 90, 100].map((percent) => Math.floor((size * percent) / 100)))
    for (const count of counts)
      for (const unique of [false, true]) {
        const data = Array.from({ length: size }, (_, sku) => ({
          sku,
          units: (73 * sku) % size < count ? (unique ? sku + 1 : sku % 3 ? 4 : 12) : 0,
        }))
        const expected = manual(data)
        assert.equal(expected.n, count)
        const table = rows.track(data, 'sku')
        const changed = count ? 0 : 7
        const edited = size ? manual([{ sku: 0, units: changed }, ...data.slice(1)]) : undefined
        for (const [plan, control] of plans) {
          assert.deepEqual(value(execute(plan, { inputs: { stock: data } })), expected)
          for (const linked of [plan, control]) {
            const session = value(linked.open({ inputs: { stock: table } }))
            assert.equal(session.mode.kind, 'incremental')
            assert.deepEqual(session.read(), expected)
            assert.equal(session.statistics().scanned, size)
            if (size) {
              table.commit([{ id: 0, patch: { units: changed } }])
              assert.equal(session.statistics().scanned, size + 1)
              assert.deepEqual(session.read(), edited)
            }
            session.dispose()
            if (size) table.commit([{ id: 0, patch: { units: data[0].units } }])
          }
        }
        table.dispose()
      }
  })
}

test('each opening rule can be disabled without changing the saved expression, edits or errors', () => {
  const made = value(compile(totals, { inputs: schemas }))
  const document = JSON.stringify(made.document)
  const huge = Number.MAX_VALUE
  const overflow = [
    { sku: 1, units: huge },
    { sku: 2, units: huge },
  ]
  const authored = problem(execute(made, { inputs: { stock: overflow } }))
  assert.deepEqual(authored.path, ['fields', 'total', 'args', 0])
  // A saved document wraps the authored expression in its value property.
  const settings = { inputs: schemas, [diagnostics]: { opening: reference } }
  const restored = value(compile(JSON.parse(document), settings))
  const expected = problem(execute(restored, { inputs: { stock: overflow } }))
  assert.deepEqual(expected.path, ['value', ...authored.path])
  assert.equal(expected.code, authored.code)
  const keys = Object.keys(reference) as (keyof typeof reference)[]
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const opening: NonNullable<Inspection['opening']> = {}
    for (const [i, key] of keys.entries()) opening[key] = !!(mask & (1 << i))
    const options = { inputs: schemas, [diagnostics]: { opening } }
    const plan = value(compile(JSON.parse(document), options))
    assert.deepEqual(plan.document, made.document)
    const table = rows.track(overflow, 'sku')
    const open = () => plan.open({ inputs: { stock: table } })
    assert.deepEqual(problem(open()), expected)
    const original = value(compile(totals, options))
    assert.deepEqual(problem(original.open({ inputs: { stock: table } })), authored)
    table.commit([{ remove: 2 }])
    const live = value(open())
    table.commit([{ id: 1, patch: { units: 5 } }])
    assert.deepEqual(live.read(), manual([{ sku: 1, units: 5 }]))
    const events: unknown[] = []
    live.subscribe((after, before) => events.push([before, after]))
    table.commit([{ remove: 1 }, { insert: { sku: 1, units: 8 } }, { insert: { sku: 2, units: 8 } }])
    assert.deepEqual(events, [
      [
        manual([{ sku: 1, units: 5 }]),
        manual([
          { sku: 1, units: 8 },
          { sku: 2, units: 8 },
        ]),
      ],
    ])
    assert.equal(JSON.stringify(plan.document), document)
    table.dispose()
  }
})

test('validation precedes a failing projection and preserves its authored field and row on retry', () => {
  for (const opening of [reference, {}]) {
    const options = { inputs: schemas, [diagnostics]: { opening } }
    const plan = value(compile(c.sum(stock, math.squareRoot(units)), options))
    const table = rows.track(
      [
        { sku: 91, units: -1 },
        { sku: 7, units: 'invalid' },
      ],
      'sku',
    )
    const open = () => plan.open({ inputs: { stock: table } })
    assert.deepEqual(problem(open()).path, ['inputs', 'stock', 7, 'units'])
    table.commit([{ id: 7, patch: { units: 4 } }])
    const failure = problem(open())
    assert.equal(failure.code, 'math.negativeRoot')
    assert.deepEqual(failure.path, ['args', 0, 'metrics', 'result', 'value'])
    assert.deepEqual(failure.context.rows, [0])
    assert.deepEqual(
      failure,
      problem(
        execute(plan, {
          inputs: {
            stock: [
              { sku: 91, units: -1 },
              { sku: 7, units: 4 },
            ],
          },
        }),
      ),
    )
    table.commit([{ id: 91, patch: { units: 9 } }])
    const session = value(open())
    assert.equal(session.read(), 5)
    table.dispose()
  }
})

test('a hidden column cannot change the output and a converted column cannot enter the index', () => {
  const data = [{ sku: 9, units: 3, internal: 12 }]
  const table = rows.track(data, 'sku')
  const transformed = z.array(z.object({ sku: z.number(), units: z.number().transform((x) => x * 2) }))
  for (const opening of [reference, {}]) {
    const options = { inputs: { stock: transformed }, [diagnostics]: { opening } }
    const twice = value(compile(c.sum(stock, units), options))
    const error = problem(twice.open({ inputs: { stock: table } }))
    assert.equal(error.code, 'operation.source')
    assert.deepEqual(error.path, ['inputs', 'stock', 9, 'units'])
    assert.equal(value(execute(twice, { inputs: { stock: data } })), 6)
  }
  const plan = value(compile(totals, { inputs: schemas }))
  const session = value(plan.open({ inputs: { stock: table } }))
  const events: unknown[] = []
  session.subscribe((result) => events.push(result))
  table.commit([{ id: 9, patch: { internal: 1 } }])
  assert.equal(session.statistics().scanned, 1)
  assert.deepEqual(events, [])
  assert.deepEqual(session.read(), manual(data))
  // A stale validator left by a failed open would reject this edit.
  table.commit([{ id: 9, patch: { units: 4 } }])
  assert.deepEqual(events, [manual([{ sku: 9, units: 4 }])])
  table.dispose()
})
