import assert from 'node:assert/strict'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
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
import { mulberry, problem, value } from './support/operation.js'

const schemas = {
  stock: z.array(
    z.object({ sku: z.number(), available: z.number(), units: z.number(), bin: z.string() }),
  ),
}
const { stock } = inputs(schemas)
const ready = c.filter(stock, compare.above(field<number>('available'), 0))
const units = field<number>('units')
const report = fields({
  products: c.count(ready),
  total: c.sum(ready, units),
  smallest: c.min(ready, units),
  largest: c.max(ready, units),
  mean: c.avg(ready, units),
})
const plan = value(compile(report, { inputs: schemas }))
const item = (sku: number, units: number, available = 1) => ({ sku, units, available, bin: 'A' })

function manual(items: ReturnType<typeof item>[]) {
  const counts = items.filter((x) => x.available > 0).map((x) => x.units)
  const total = counts.reduce((a, b) => a + b, 0)
  return {
    products: counts.length,
    total,
    smallest: counts.length ? Math.min(...counts) : null,
    largest: counts.length ? Math.max(...counts) : null,
    mean: counts.length ? total / counts.length : null,
  }
}

test('seed 73: warehouse extrema and mean agree with a full snapshot after every edit', () => {
  const table = rows.track([], 'sku')
  const live = value(plan.open({ inputs: { stock: table } }))
  assert.equal(live.mode.kind, 'incremental')
  const events: unknown[] = []
  live.subscribe((now, before) => events.push([before, now]))
  const mirror = new Map<number, ReturnType<typeof item>>()
  function replace(sku: number, units?: number, available = 1, reinsert = false) {
    const previous = manual([...mirror.values()])
    const edits: rows.RowEdit[] = []
    if (units === undefined || reinsert) {
      edits.push({ remove: sku })
      mirror.delete(sku)
    }
    if (units !== undefined) {
      const next = item(sku, units, available)
      edits.push(mirror.has(sku) ? { id: sku, patch: { units, available } } : { insert: next })
      mirror.set(sku, next)
    }
    table.commit(edits)
    const snapshot = [...mirror.values()]
    const expected = manual(snapshot)
    assert.deepEqual(live.read(), expected)
    assert.deepEqual(value(execute(plan, { inputs: { stock: snapshot } })), expected)
    assert.deepEqual(
      events.splice(0),
      isDeepStrictEqual(previous, expected) ? [] : [[previous, expected]],
    )
  }
  replace(0, 12)
  replace(1, 12)
  replace(0)
  replace(1, 5, 0, true)
  replace(1, 5)
  replace(1)
  const random = mulberry(73)
  for (let i = 0; i < 150; i++) {
    const sku = Math.floor(random() * 12)
    const kind = mirror.has(sku) ? random() : 1
    if (kind < 0.2) replace(sku)
    else replace(sku, Math.floor(random() * 7), Number(random() > 0.3), kind < 0.4)
  }
  assert.equal(live.statistics().evaluations, 0)
  table.dispose()
})

test('unrelated edits and rejected batches preserve both warehouses and all five measures', () => {
  const a = rows.track([item(1, 4)], 'sku')
  const b = rows.track([item(1, 8)], 'sku')
  const first = value(plan.open({ inputs: { stock: a } }))
  const second = value(plan.open({ inputs: { stock: b } }))
  const roots = value(compile(c.map(stock, math.squareRoot(units)), { inputs: schemas }))
  const guard = value(roots.open({ inputs: { stock: a } }))
  const stats = first.statistics()
  const events: unknown[] = []
  first.subscribe((now) => events.push(now))
  second.subscribe((now) => events.push(now))
  a.commit([{ id: 1, patch: { bin: 'B' } }])
  assert.throws(() => a.commit([{ id: 1, patch: { bin: 1 } }]))
  assert.throws(() => a.commit([{ id: 1, patch: { units: -1 } }, { insert: item(2, 100) }]))
  assert.equal(a.revision, 1)
  assert.equal(a.get(2), undefined)
  assert.deepEqual(first.statistics(), stats)
  assert.deepEqual(first.read(), manual([item(1, 4)]))
  assert.deepEqual(guard.read(), [2])
  assert.deepEqual(events, [])
  a.commit([{ id: 1, patch: { units: 9 } }])
  assert.deepEqual(second.read(), manual([item(1, 8)]))
  a.dispose()
  assert.equal(problem(first.refresh()).code, 'operation.closed')
  b.commit([{ id: 1, patch: { available: 0 } }])
  assert.deepEqual(events, [manual([item(1, 9)]), manual([])])
  b.dispose()
})
