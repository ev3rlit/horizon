import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  field,
  fields,
  inputs,
  math,
} from '../packages/engine/src/operation/index.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number(), flag: z.string() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const report = fields({ survivors: c.count(living), health: c.sum(living, hp) })
const plan = value(compile(report, { inputs: schemas }))
const ship = (id: string, hp: number) => ({ id, hp, flag: 'blue' })

test('merged measures follow filter transitions, removal and reinsertion without intermediate reports', () => {
  const table = rows.track([ship('a', 12), ship('b', 0)])
  const session = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(session.mode.kind, 'incremental')
  const heard: unknown[] = []
  session.subscribe((now, before) => heard.push([before, now]))
  function edit(changes: rows.RowEdit[], survivors: number, health: number, projections: number) {
    const before = session.read()
    const scanned = session.statistics().scanned
    table.commit(changes)
    const expected = { survivors, health }
    assert.deepEqual(session.read(), expected)
    assert.deepEqual(
      heard.splice(0),
      before.health === health && before.survivors === survivors ? [] : [[before, expected]],
    )
    assert.equal(session.statistics().evaluations, 0)
    assert.equal(session.statistics().scanned - scanned, projections)
  }
  edit([{ id: 'a', patch: { hp: 0 } }], 0, 0, 1)
  edit([{ id: 'a', patch: { hp: 3 } }], 1, 3, 1)
  edit([{ insert: ship('c', 5) }], 2, 8, 1)
  edit([{ remove: 'a' }], 1, 5, 0)
  edit([{ insert: ship('a', 6) }], 2, 11, 1)
  edit([{ remove: 'a' }, { insert: ship('a', 7) }], 2, 12, 1)
  edit(
    [
      { id: 'a', patch: { hp: 0 } },
      { id: 'b', patch: { hp: 7 } },
    ],
    2,
    12,
    2,
  )
  edit([{ remove: 'c' }, { id: 'b', patch: { hp: 9 } }], 1, 9, 1)
  table.dispose()
})

test('an unused column still requires validation, and a later refusal cannot install a prepared pair', () => {
  const table = rows.track([ship('a', 4)])
  const session = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(session.mode.kind, 'incremental')
  const roots = value(compile(c.map(fleet, math.squareRoot(hp)), { inputs: schemas }))
  const other = value(roots.open({ inputs: { fleet: table } }))
  const heard: unknown[] = []
  session.subscribe((now) => heard.push([now, other.read()]))
  const initial = session.statistics()
  table.commit([{ id: 'a', patch: { flag: 'red' } }])
  function refusal(patch: Record<string, unknown>) {
    try {
      table.commit([{ id: 'a', patch }])
    } catch (error) {
      return (error as { data: ReturnType<typeof problem> }).data
    }
    assert.fail('expected a refused edit')
  }
  const invalid = refusal({ flag: 3 })
  assert.equal(invalid.code, 'schema.invalid')
  assert.deepEqual(invalid.path, ['inputs', 'fleet', 'a', 'flag'])
  assert.equal(refusal({ hp: -1 }).code, 'math.negativeRoot')
  assert.equal(table.revision, 1)
  assert.deepEqual(table.get('a'), { id: 'a', hp: 4, flag: 'red' })
  assert.deepEqual(session.read(), { survivors: 1, health: 4 })
  assert.deepEqual(session.statistics(), initial)
  assert.deepEqual(other.read(), [2])
  assert.equal(heard.length, 0)
  table.commit([{ id: 'a', patch: { hp: 9 } }])
  assert.deepEqual(heard, [[{ survivors: 1, health: 9 }, [3]]])
  table.dispose()
})

test('one plan keeps the two worlds independent through unsubscribe and disposal', () => {
  const tableA = rows.track([ship('a', 2)])
  const tableB = rows.track([ship('a', 5)])
  const a = value(plan.open({ inputs: { fleet: tableA } }))
  const b = value(plan.open({ inputs: { fleet: tableB } }))
  const display = value(plan.open({ inputs: { fleet: tableA } }))
  for (const session of [a, b, display]) assert.equal(session.mode.kind, 'incremental')
  const counts = [0, 0, 0]
  const stop = a.subscribe(() => counts[0]++)
  b.subscribe(() => counts[1]++)
  display.subscribe(() => counts[2]++)
  tableA.commit([{ id: 'a', patch: { hp: 3 } }])
  assert.deepEqual(counts, [1, 0, 1])
  assert.deepEqual(b.read(), { survivors: 1, health: 5 })
  assert.equal(b.statistics().scanned, 1)
  stop()
  display.dispose()
  tableA.commit([{ id: 'a', patch: { hp: 6 } }])
  assert.deepEqual(a.read(), { survivors: 1, health: 6 })
  assert.equal(problem(display.refresh()).code, 'operation.closed')
  tableA.dispose()
  assert.equal(problem(a.refresh()).code, 'operation.closed')
  tableB.commit([{ id: 'a', patch: { hp: 0 } }])
  assert.deepEqual(b.read(), { survivors: 0, health: 0 })
  assert.deepEqual(counts, [1, 1, 1])
  tableB.dispose()
})

test('warehouse totals depend on the selected quantity and the independent availability column', () => {
  const schemas = {
    stock: z.array(z.object({ sku: z.string(), available: z.number(), units: z.number() })),
  }
  const { stock } = inputs(schemas)
  const items = c.filter(stock, compare.above(field<number>('available'), 0))
  const total = fields({ units: c.sum(items, field<number>('units')), products: c.count(items) })
  const inventory = rows.track([{ sku: 'tea', available: 0, units: 10 }], 'sku')
  const plan = value(compile(total, { inputs: schemas }))
  const session = value(plan.open({ inputs: { stock: inventory } }))
  assert.equal(session.mode.kind, 'incremental')
  assert.deepEqual(session.read(), { units: 0, products: 0 })
  inventory.commit([{ id: 'tea', patch: { available: 1 } }])
  assert.deepEqual(session.read(), { units: 10, products: 1 })
  inventory.commit([{ id: 'tea', patch: { units: 8 } }])
  assert.deepEqual(session.read(), { units: 8, products: 1 })
  assert.deepEqual(Object.keys(session.read()), ['units', 'products'])
  inventory.dispose()
})
