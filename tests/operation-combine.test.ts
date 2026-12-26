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
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { EngineFault } from '../packages/engine/src/result.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), shield: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const active = c.filter(fleet, compare.above(field('shield'), 0))
const measures = fields({ health: c.sum(active, hp), ships: c.count(active) })
const ship = (id: number, hp: number) => ({ id, hp, shield: 2 })

test('all sixteen optimization modes preserve results, document, overflow path and rollback', () => {
  const max = Number.MAX_VALUE
  const overflow = [ship(1, max), ship(2, max)]
  const reference = value(compile(measures, { inputs: schemas }))
  const expected = problem(execute(reference, { inputs: { fleet: overflow } }))
  assert.deepEqual(expected.path, ['fields', 'health', 'args', 0])
  for (let mask = 0; mask < 16; mask++) {
    const combine = !!(mask & 8)
    const options = {
      inputs: schemas,
      optimize: { fuse: !!(mask & 1), share: !!(mask & 2), fold: !!(mask & 4) },
      [diagnostics]: { combine },
    }
    const plan = value(compile(measures, options))
    const original = JSON.stringify(plan.document)
    const other = { ...options, [diagnostics]: { combine: !combine } }
    assert.deepEqual(plan.document, value(compile(measures, other)).document)
    assert.deepEqual(problem(execute(plan, { inputs: { fleet: overflow } })), expected)
    const table = rows.track([ship(1, max)])
    const live = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(live.mode.kind, combine ? 'incremental' : 'full')
    assert.deepEqual(plan.explain().incremental.fleet.eligible, combine)
    assert.throws(
      () => table.commit([{ insert: overflow[1] }]),
      (error) => {
        assert.ok(error instanceof EngineFault)
        assert.deepEqual(error.data, expected)
        return true
      },
    )
    assert.deepEqual([table.revision, live.read()], [0, { health: max, ships: 1 }])
    table.commit([{ insert: ship(2, -max) }, { insert: ship(3, 1) }])
    assert.deepEqual(live.read(), { health: 1, ships: 3 })
    assert.deepEqual(Object.keys(live.read()), ['health', 'ships'])
    assert.equal(JSON.stringify(plan.document), original)
    table.dispose()
  }
})

test('unrelated inputs, host clocks and extra metrics retain their original evaluations', () => {
  const table = rows.track([ship(1, 7)])
  let reads = 0
  const plan = value(compile(measures, { inputs: { ...schemas, other: z.number() } }))
  const session = value(plan.open({ inputs: { fleet: table, other: () => ++reads } }))
  assert.equal(session.mode.kind, 'full')
  const timed = value(
    value(compile(measures, { inputs: schemas })).open({
      tick: () => ++reads,
      inputs: { fleet: table },
    }),
  )
  assert.equal(timed.mode.kind, 'full')
  table.commit([{ id: 1, patch: { shield: 0 } }])
  assert.equal(reads, 4)
  table.dispose()
  const copy = structuredClone(measures) as Extract<Operation, { fields: unknown }>
  const total = copy.fields.health
  assert.ok(total && typeof total === 'object' && 'op' in total)
  const group = total.args[0]
  assert.ok(group && typeof group === 'object' && 'metrics' in group)
  group.metrics.extra = { kind: 'sum', value: { op: 'div', args: [1, 0] } }
  const hidden = value(compile(copy, { inputs: schemas }))
  assert.equal(hidden.explain().incremental.fleet.eligible, false)
  assert.equal(execute(hidden, { inputs: { fleet: [ship(1, 5)] } }).ok, false)
})
