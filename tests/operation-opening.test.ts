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
  type Declaration,
} from '../packages/engine/src/operation/index.js'
import { diagnostics, type Inspection } from '../packages/engine/src/operation/optimizer.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), lane: z.string() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const report = fields({ n: c.count(living), total: c.sum(living, hp), max: c.max(living, hp) })
const ship = (id: number, hp: number) => ({ id, hp, lane: 'north' })
type Opening = NonNullable<Inspection['opening']>
const reference: Opening = {}
function inspect(expr: Declaration, settings: Opening) {
  const work: Record<string, number> = {}
  const opening: Opening = {
    ...settings,
    observe(stage) {
      work[stage] = (work[stage] ?? 0) + 1
    },
  }
  const options = { inputs: schemas, [diagnostics]: { opening } }
  const plan = value(compile(expr, options))
  return { plan, work }
}

test('initial replay counts validated rows, emitted contributions and membership writes separately', () => {
  const { plan, work } = inspect(report, reference)
  const data = [ship(1, 3), ship(2, 0), ship(3, 9)]
  const table = rows.track(data)
  assert.equal(plan.explain().incremental.fleet.eligible, true)
  assert.deepEqual(work, {})
  const session = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(session.mode.kind, 'incremental')
  assert.deepEqual(work, {
    connect: 2,
    'initial-list': 2,
    validate: 3,
    project: 3,
    singleton: 3,
    contribute: 2,
    'serialize-key': 2,
    'member-write': 2,
  })
  assert.deepEqual(session.statistics(), { evaluations: 0, scanned: 3, groups: 1 })
  assert.deepEqual(session.read(), { n: 2, total: 12, max: 9 })
  const snapshot = value(execute(plan, { inputs: { fleet: data } }))
  assert.deepEqual(session.read(), snapshot)
  const initial = { ...work }
  table.commit([{ id: 3, patch: { lane: 'east' } }])
  assert.deepEqual(work, { ...initial, validate: 4 })
  table.commit([{ id: 1, patch: { hp: 0 } }])
  assert.deepEqual(work, { ...initial, validate: 5, project: 4, singleton: 4, 'member-write': 3 })
  assert.deepEqual(session.read(), { n: 1, total: 9, max: 9 })
  session.dispose()
  const disposed = { ...work }
  table.commit([{ id: 3, patch: { hp: 0 } }])
  assert.deepEqual(work, disposed)
  table.dispose()
})

test('commits before the first read, refusal, listeners and release agree with snapshots', () => {
  const table = rows.track([ship(2, 12), ship(3, 4)])
  const { plan } = inspect(report, reference)
  const session = value(plan.open({ inputs: { fleet: table } }))
  table.commit([{ id: 2, patch: { hp: 0 } }])
  const expected = { n: 1, total: 4, max: 4 }
  const events: unknown[] = []
  session.subscribe((now, previous) => events.push({ now, previous, revision: table.revision }))
  assert.deepEqual(session.read(), expected)
  assert.deepEqual(events, [])
  assert.throws(() => table.commit([{ id: 2, patch: { lane: 17 } }]))
  assert.equal(table.revision, 1)
  assert.deepEqual(events, [])
  table.commit([{ remove: 2 }, { insert: ship(2, 4) }])
  const next = value(execute(plan, { inputs: { fleet: [ship(3, 4), ship(2, 4)] } }))
  assert.deepEqual(next, { n: 2, total: 8, max: 4 })
  assert.deepEqual(events, [{ now: next, previous: expected, revision: 2 }])
  session.dispose()
  table.commit([{ remove: 2 }])
  assert.equal(events.length, 1)
  table.dispose()
})

test('validation completes before evaluation and a failed initial aggregate leaves no participant', () => {
  const huge = Number.MAX_VALUE
  const { plan, work } = inspect(report, reference)
  const table = rows.track([ship(9, huge), ship(8, huge), { ...ship(7, 0), lane: 7 }])
  const open = () => plan.open({ inputs: { fleet: table } })
  const invalid = problem(open())
  assert.deepEqual(invalid.path, ['inputs', 'fleet', 7, 'lane'])
  assert.equal(work.project, undefined)
  table.commit([{ id: 7, patch: { lane: 'south' } }])
  const overflow = problem(open())
  const snapshot = problem(
    execute(plan, { inputs: { fleet: [ship(9, huge), ship(8, huge), ship(7, 0)] } }),
  )
  assert.deepEqual(overflow.path, snapshot.path)
  assert.equal(overflow.code, snapshot.code)
  const failed = { ...work }
  table.commit([{ id: 8, patch: { hp: 'invalid' } }])
  assert.deepEqual(work, failed)
  table.commit([{ id: 8, patch: { hp: 0 } }])
  const session = value(open())
  assert.deepEqual(session.read(), { n: 1, total: huge, max: huge })
  table.dispose()
  assert.throws(() => session.read())
})
