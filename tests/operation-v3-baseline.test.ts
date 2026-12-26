import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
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
  logic,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), lane: z.string() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const alive = compare.above(hp, 0)
const living = c.filter(fleet, alive)
const independent = fields({ n: c.count(living), total: c.sum(living, hp), max: c.max(living, hp) })
const summary = c.summarize(living, { n: c.count, total: (g) => c.sum(g, hp), max: (g) => c.max(g, hp) })
const source = Array.from({ length: 20000 }, (_, id) => ({ id, hp: id ? 4 : 12, lane: 'north' }))

test('row steps and collection expressions persist the same projection and ranked groups', () => {
  const totals = c.groupBy(
    c.map(c.filter(fleet, alive), fields({ lane: field('lane'), health: field('hp') })),
    { lane: field('lane') },
    { ships: c.count, strength: (group) => c.sum(group, field('health')) },
  )
  const strongest = c.limit(c.sortBy(totals, c.desc('strength')), 1)
  const pipeline = rows.pipe(
    fleet,
    rows.where(alive),
    rows.project({ lane: rows.field('lane'), health: rows.field('hp') }),
    rows.groupBy(
      { lane: rows.field('lane') },
      {
        ships: rows.count(),
        strength: rows.sum(rows.field('health')),
      },
    ),
    rows.sortBy(rows.desc('strength')),
    rows.limit(1),
  )

  const plan = value(compile(strongest, { inputs: schemas }))
  assert.deepEqual(value(compile(pipeline, { inputs: schemas })).document, plan.document)
  const data = source.slice(0, 3)
  for (const doc of [JSON.parse(JSON.stringify(plan.document)), parse(stringify(plan.document))]) {
    const restored = value(compile(doc, { inputs: schemas }))
    assert.deepEqual(restored.document, plan.document)
    assert.deepEqual(value(execute(restored, { inputs: { fleet: data } })), [
      { lane: 'north', ships: 3, strength: 20 },
    ])
  }
})

test('v2 control: separate reductions and a summary match manual totals and committed snapshots', () => {
  const table = rows.track(source)
  const options = {
    inputs: schemas,
    [diagnostics]: { combine: false, project: false },
    optimize: { fuse: false, share: false, fold: false },
  }
  const reference = value(compile(independent, options))
  const sessions = [reference, value(compile(summary, { inputs: schemas }))].map((p) =>
    value(p.open({ inputs: { fleet: table } })),
  )
  const recorded: unknown[][] = [[], []]
  sessions.forEach((s, i) => s.subscribe((v) => recorded[i].push(v)))
  function check(data: typeof source) {
    const survivors = data.filter((r) => r.hp > 0)
    const expected = {
      n: survivors.length,
      total: survivors.reduce((s, r) => s + r.hp, 0),
      max: Math.max(...survivors.map((r) => r.hp)),
    }
    assert.deepEqual(value(execute(reference, { inputs: { fleet: data } })), expected)
    for (const s of sessions) assert.deepEqual(s.read(), expected)
  }
  check(source)
  const start = sessions.map((s) => s.statistics().scanned)
  assert.deepEqual(start, [60000, 20000])
  table.commit([{ id: 0, patch: { hp: 0 } }])
  check([{ ...source[0], hp: 0 }, ...source.slice(1)])
  assert.deepEqual(
    sessions.map((s, i) => s.statistics().scanned - start[i]),
    [59997, 1],
  )
  assert.deepEqual(recorded, [
    [{ n: 19999, total: 79996, max: 4 }],
    [{ n: 19999, total: 79996, max: 4 }],
  ])
  table.dispose()
})

test('scalar membership and positions can be expressed with existing rows', () => {
  const run = (expr: rows.Value) => value(execute(value(compile(expr)), {}))
  const a = list('B', 'A', 'B', 'C')
  const b = list('C', 'D', 'C')
  const member = (x: rows.Operation<string>) => c.some(b, (y) => compare.equals(x, y))
  const union = c.distinct(c.flatMap(list(a, b), (row) => row))
  const common = c.filter(c.distinct(a), member)
  const diff = c.filter(a, (x) => logic.not(member(x)))
  assert.deepEqual(run(list(union, common, diff)), [['B', 'A', 'C', 'D'], ['C'], ['B', 'A', 'B']])
  const length = (xs: rows.Value) => rows.op('length', xs)
  const at = (xs: rows.Value, i: rows.Value) => rows.lookup(xs, i)
  const indexes = c.range(0, rows.op('min', length(a), length(b)))
  const zipped = c.map(indexes, (i) => list(at(a, i), at(b, i)))
  assert.deepEqual(run(zipped), [
    ['B', 'C'],
    ['A', 'D'],
    ['B', 'C'],
  ])

  const starts = c.filter(c.range(0, length(a)), (i) => compare.equals(rows.op('mod', i, 3), 0))
  const chunks = c.map(starts, (i) =>
    c.map(c.range(i, rows.op('min', rows.op('add', i, 3), length(a))), (j) => at(a, j)),
  )
  assert.deepEqual(run(chunks), [['B', 'A', 'B'], ['C']])
})
