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
  list,
  math,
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
const reference: Opening = { omitMembers: false, fixedKeys: false, shareInitial: false }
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
    'initial-fields': 2,
    validate: 3,
    project: 3,
    singleton: 3,
    contribute: 2,
    'serialize-key': 2,
    'member-write': 2,
    position: 1,
  })
  assert.deepEqual(session.statistics(), { evaluations: 0, scanned: 3, groups: 1 })
  assert.deepEqual(session.read(), { n: 2, total: 12, max: 9 })
  const snapshot = value(execute(plan, { inputs: { fleet: data } }))
  assert.deepEqual(session.read(), snapshot)
  const initial = { ...work }
  table.commit([{ id: 3, patch: { lane: 'east' } }])
  assert.deepEqual(work, { ...initial, validate: 4 })
  table.commit([{ id: 1, patch: { hp: 0 } }])
  assert.deepEqual(work, {
    ...initial,
    validate: 5,
    project: 4,
    singleton: 4,
    'member-write': 3,
    position: 2,
  })
  assert.deepEqual(session.read(), { n: 1, total: 9, max: 9 })
  session.dispose()
  const disposed = { ...work }
  table.commit([{ id: 3, patch: { hp: 0 } }])
  assert.deepEqual(work, disposed)
  table.dispose()
})

for (const [name, settings] of [
  ['reference', reference],
  ['optimized', {}],
] as const) {
  test(
    name + ' commits before the first read, refusal, listeners and release agree with snapshots',
    () => {
      const table = rows.track([ship(2, 12), ship(3, 4)])
      const { plan } = inspect(report, settings)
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
    },
  )

  test(
    name +
      ' validation completes before evaluation and a failed initial aggregate leaves no participant',
    () => {
      const huge = Number.MAX_VALUE
      const { plan, work } = inspect(report, settings)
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
    },
  )
}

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
    assert.equal(work.position ?? 0, 0)
    assert.equal(work['serialize-key'] ?? 0, 0)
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
  for (const { work } of [constant, grouped]) {
    assert.equal(work['member-write'], 6)
    assert.ok(work.position > 0)
    assert.equal(work['serialize-key'], 3)
  }
  table.dispose()
})

test('one input row supplies at most one metric tuple without singleton arrays or empty key records', () => {
  const summary = c.summarize(living, {
    keys: c.count,
    values: (g) => c.sum(g, hp),
    low: (g) => c.min(g, hp),
    high: (g) => c.max(g, hp),
    mean: (g) => c.avg(g, hp),
  })
  for (const expr of [report, summary]) {
    const table = rows.track([ship(1, 3), ship(2, -1), ship(3, 9)])
    const { plan, work } = inspect(expr, {})
    const generic = inspect(expr, { directRow: false })
    assert.deepEqual(plan.document, generic.plan.document)
    assert.deepEqual(plan.explain(), generic.plan.explain())
    const a = value(plan.open({ inputs: { fleet: table } }))
    const b = value(generic.plan.open({ inputs: { fleet: table } }))
    assert.equal(a.mode.kind, 'incremental')
    function check(scanned: number, emitted: number, rows: ReturnType<typeof ship>[]) {
      assert.deepEqual(a.read(), b.read())
      assert.deepEqual(a.read(), value(execute(plan, { inputs: { fleet: rows } })))
      assert.equal(a.statistics().scanned, scanned)
      assert.equal(work.project, scanned)
      assert.equal(work.contribute, emitted)
      assert.equal(work.singleton ?? 0, 0)
      assert.equal(generic.work.singleton, scanned)
      assert.equal(work['serialize-key'] ?? 0, 0)
      assert.equal(generic.work['serialize-key'] ?? 0, 0)
    }
    check(3, 2, [ship(1, 3), ship(2, -1), ship(3, 9)])
    table.commit([{ id: 1, patch: { hp: 0 } }])
    check(4, 2, [ship(1, 0), ship(2, -1), ship(3, 9)])
    table.commit([{ id: 2, patch: { hp: 2 } }])
    check(5, 3, [ship(1, 0), ship(2, 2), ship(3, 9)])
    table.dispose()
  }
})

test('direct reductions normalize negative zero and retain the numerical accumulation rules', () => {
  const data = [ship(1, -0), ship(2, 1e20), ship(3, 1), ship(4, -1e20)]
  const table = rows.track(data)
  const sum = inspect(c.sum(fleet, hp), {})
  const live = value(sum.plan.open({ inputs: { fleet: table } }))
  assert.equal(live.read(), 1)
  assert.equal(sum.work.singleton, undefined)
  table.commit([{ remove: 2 }, { remove: 3 }, { remove: 4 }])
  for (const expr of [c.min(fleet, hp), c.max(fleet, hp), c.avg(fleet, hp), c.sum(fleet, hp)]) {
    const { plan, work } = inspect(expr, {})
    const s = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(s.read(), 0)
    assert.equal(work.singleton, undefined)
  }
  table.dispose()
})

test('row expansion, computed values, ordered distinct and non-numeric filters use the generic projection', () => {
  const data = [ship(1, 7), ship(2, 3)]
  const doubled = c.flatMap(fleet, (row) => list(row, row))
  for (const [expr, expected, count] of [
    [c.summarize(doubled, { keys: c.count, values: (g) => c.sum(g, hp) }), { keys: 4, values: 20 }, 4],
    [c.sum(fleet, math.multiply(hp, 2)), 20, 2],
    [c.distinct(fleet, hp), [7, 3], 2],
    [c.count(c.filter(fleet, compare.equals(field<string>('lane'), 'north'))), 2, 2],
  ] as const) {
    const table = rows.track(data)
    const { plan, work } = inspect(expr, { directRow: true })
    const s = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(s.mode.kind, 'incremental')
    assert.deepEqual(s.read(), expected)
    assert.deepEqual(s.read(), value(execute(plan, { inputs: { fleet: data } })))
    assert.equal(work.singleton, 2)
    assert.equal(work.contribute, count)
    assert.equal(work['serialize-key'], undefined)
    table.commit([{ remove: 1 }])
    assert.deepEqual(s.read(), value(execute(plan, { inputs: { fleet: [data[1]] } })))
    table.dispose()
  }
})

test('a refined numeric column keeps the general projection even when its value is unchanged', () => {
  const work: string[] = []
  const options = {
    inputs: { fleet: z.array(z.object({ id: z.number(), hp: z.number().min(0) })) },
    [diagnostics]: { opening: { observe: (event: string) => work.push(event) } },
  }
  const plan = value(compile(c.sum(fleet, hp), options))
  const table = rows.track([ship(1, 5)])
  const live = value(plan.open({ inputs: { fleet: table } }))
  assert.equal(live.read(), 5)
  assert.equal(work.filter((k) => k === 'singleton').length, 1)
  assert.throws(() => table.commit([{ id: 1, patch: { hp: -1 } }]))
  assert.equal(live.read(), 5)
  table.dispose()
})

test('an initial list is local to one open, with independent sessions, worlds and subscriptions', () => {
  const a = rows.track([ship(1, 12), ship(2, 0)])
  const b = rows.track([ship(1, 7)])
  const { plan, work } = inspect(report, {})
  const events: unknown[] = []
  a.subscribe((event) => events.push(event.changes.map((c) => c.fields)))
  const open = (fleet: typeof a) => value(plan.open({ inputs: { fleet } }))
  const first = open(a)
  const second = open(a)
  const other = open(b)
  assert.deepEqual(work, { connect: 6, 'initial-list': 3, validate: 5, project: 5, contribute: 3 })
  assert.deepEqual(events, [])
  assert.equal(first.statistics().scanned, 2)
  assert.deepEqual(first.read(), second.read())
  assert.deepEqual(other.read(), { n: 1, total: 7, max: 7 })
  first.dispose()
  a.commit([{ id: 2, patch: { lane: 'west' } }])
  assert.equal(work.validate, 6)
  assert.equal(work.project, 5)
  a.commit([{ id: 1, patch: { hp: 9 } }])
  assert.equal(work.validate, 7)
  assert.equal(work.project, 6)
  assert.deepEqual(events, [[['lane']], [['hp']]])
  assert.deepEqual(second.read(), { n: 1, total: 9, max: 9 })
  assert.deepEqual(other.read(), { n: 1, total: 7, max: 7 })
  a.dispose()
  assert.throws(() => second.read())
  b.commit([{ remove: 1 }])
  assert.deepEqual(other.read(), { n: 0, total: 0, max: null })
  b.dispose()
})

test('a revision change between connections forces a fresh replay, and inactive tables cannot be reused', () => {
  for (const edit of ['change', 'dispose'] as const) {
    const table = rows.track([ship(1, 12)])
    const stages: string[] = []
    const opening: Opening = {
      observe(stage) {
        stages.push(stage)
        if (stage !== 'validate' || table.revision !== 0) return
        if (edit === 'dispose') table.dispose()
        else table.commit([{ id: 1, patch: { hp: 3 } }])
      },
    }
    const options = { inputs: schemas, [diagnostics]: { opening } }
    const plan = value(compile(report, options))
    const result = plan.open({ inputs: { fleet: table } })
    if (edit === 'dispose') {
      assert.match(problem(result).message ?? '', /Inactive change source/)
      assert.equal(stages.includes('project'), false)
    } else {
      assert.deepEqual(value(result).read(), { n: 1, total: 3, max: 3 })
      assert.equal(stages.filter((s) => s === 'initial-list').length, 2)
      assert.equal(table.revision, 1)
      table.dispose()
    }
  }
})

test('custom schema checks use independent replays, including a reentrant edit', () => {
  for (const reenter of [false, true]) {
    const table = rows.track([ship(1, 12)])
    const stages: string[] = []
    const schema = schemas.fleet.element.refine(() => {
      if (reenter && table.revision === 0) table.commit([{ id: 1, patch: { hp: 6 } }])
      return true
    })
    const options = {
      inputs: { fleet: z.array(schema) },
      [diagnostics]: { opening: { observe: (stage: string) => stages.push(stage) } },
    }
    const plan = value(compile(c.sum(fleet, hp), options))
    const s = value(plan.open({ inputs: { fleet: table } }))
    assert.equal(s.read(), reenter ? 6 : 12)
    assert.equal(stages.filter((s) => s === 'initial-list').length, 2)
    assert.equal(stages.filter((s) => s === 'validate').length, 1)
    table.dispose()
  }
})

test('the directly read aggregate stays silent when a batch changes only member order or distribution', () => {
  const query = rows.compileQuery({
    value: rows.pipe(rows.read('input'), rows.reduce(rows.sum(rows.field('hp')))),
  })
  const table = rows.track([ship(1, 4), ship(2, 7)])
  const view = query.materialize(table)
  const events: unknown[] = []
  view.subscribe((change) => events.push(change))
  table.commit([{ remove: 1 }, { insert: ship(1, 4) }])
  table.commit([
    { id: 1, patch: { hp: 5 } },
    { id: 2, patch: { hp: 6 } },
  ])
  assert.equal(view.read(), 11)
  assert.deepEqual(events, [])
  table.commit([{ remove: 2 }])
  table.commit([{ remove: 1 }])
  assert.equal(view.read(), 0)
  assert.deepEqual(events, [
    { revision: 3, groups: [{ before: { result: 11 }, after: { result: 5 } }] },
    { revision: 4, groups: [{ before: { result: 5 }, after: { result: 0 } }] },
  ])
  table.dispose()
})
