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
const reference: Opening = { omitMembers: false }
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

test('a whole aggregate needs no member tree even when extrema tie and distinct changes order', () => {
  const table = rows.track([ship(1, 9), ship(2, 3), ship(3, 9)])
  const summary = c.summarize(fleet, {
    n: c.count,
    max: (g) => c.max(g, hp),
    min: (g) => c.min(g, hp),
    order: (g) => c.distinct(g, hp),
  })
  const { plan, work } = inspect(summary, {})
  const control = inspect(summary, reference)
  const open = (p: typeof plan) => value(p.open({ inputs: { fleet: table } }))
  const live = open(plan)
  const previous = open(control.plan)
  const a: unknown[] = [],
    b: unknown[] = []
  live.subscribe((next, old) => a.push([old, next]))
  previous.subscribe((next, old) => b.push([old, next]))
  function check(rows: number[]) {
    assert.deepEqual(live.read(), {
      n: rows.length,
      min: rows.length ? Math.min(...rows) : null,
      max: rows.length ? Math.max(...rows) : null,
      order: [...new Set(rows)],
    })
    assert.deepEqual(live.read(), previous.read())
    assert.deepEqual(a, b)
    assert.deepEqual(live.statistics(), previous.statistics())
    assert.equal(work['member-write'] ?? 0, 0)
  }
  check([9, 3, 9])
  table.commit([{ remove: 1 }])
  check([3, 9])
  table.commit([{ remove: 3 }, { remove: 2 }])
  check([])
  table.commit([{ insert: ship(1, 3) }, { insert: ship(3, 9) }])
  check([3, 9])
  assert.equal(control.work['member-write'], 8)
  table.dispose()
})

test('group membership survives a constant key and group order follows the first surviving row', () => {
  const table = rows.track([ship(1, 3), { ...ship(2, 8), lane: 'west' }, ship(3, 4)])
  const grouped = inspect(c.groupBy(fleet, { lane: field('lane') }, { n: c.count }), {})
  const empty = compile(c.groupBy(fleet, {}, { n: c.count }), { inputs: schemas })
  assert.match(problem(empty).message ?? '', /Expected a group key/)
  const constant = inspect(c.groupBy(fleet, { all: 1 }, { n: c.count }), {})
  const groups = value(grouped.plan.open({ inputs: { fleet: table } }))
  const totals = value(constant.plan.open({ inputs: { fleet: table } }))
  assert.deepEqual(groups.read(), [
    { lane: 'north', n: 2 },
    { lane: 'west', n: 1 },
  ])
  table.commit([{ remove: 1 }])
  assert.deepEqual(groups.read(), [
    { lane: 'west', n: 1 },
    { lane: 'north', n: 1 },
  ])
  assert.deepEqual(totals.read(), [{ all: 1, n: 2 }])
  table.commit([{ remove: 2 }, { remove: 3 }])
  assert.deepEqual(groups.read(), [])
  assert.deepEqual(totals.read(), [])
  for (const { work } of [constant, grouped]) assert.equal(work['member-write'], 6)
  table.dispose()
})
