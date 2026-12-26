import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  fields,
  field,
  inputs,
  lookup,
  math,
  pipe,
  type Operand,
  type CompileOptions,
} from '../packages/engine/src/operation/index.js'
import { diagnostics, type Inspection } from '../packages/engine/src/operation/optimizer.js'
import { value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field<number>('hp')
const living = c.filter(fleet, compare.above(hp, 0))
const report = (expr: Operand, options: CompileOptions = {}) => {
  const reports: Parameters<NonNullable<Inspection['report']>>[0][] = []
  const settings = {
    inputs: schemas,
    ...options,
    [diagnostics]: { report: (item: (typeof reports)[number]) => reports.push(item) },
  }
  const plan = value(compile(expr, settings))
  const item = reports[0]
  assert.deepEqual(JSON.parse(JSON.stringify(item)), item)
  return { plan, ...item }
}

test('aggregate candidates retain both authored paths across aliases, sharing and document formats', () => {
  const direct = fields({ ships: c.count(living), health: c.sum(living, hp) })
  const viaPipe = pipe(
    fleet,
    (source) => c.filter(source, (s) => compare.above(lookup(s, 'hp'), 0)),
    (l) => fields({ ships: c.count(l), health: c.sum(l, (s) => lookup(s, 'hp')) }),
  )
  const first = report(direct)
  assert.deepEqual(first.paths, [
    ['fields', 'ships', 'args', 0],
    ['fields', 'health', 'args', 0],
  ])
  for (const expr of [
    direct,
    viaPipe,
    parse(stringify(first.plan.document)),
    JSON.parse(JSON.stringify(first.plan.document)),
  ]) {
    for (const share of [true, false]) {
      const info = report(expr, { optimize: { share } })
      assert.equal(info.reason, 'compatible')
      assert.equal(info.slot, 'fleet')
      assert.deepEqual(info.columns, ['hp'])
      assert.equal(info.paths.length, 2)
      assert.deepEqual(
        info.plan.document,
        value(compile(expr, { inputs: schemas, optimize: { share } })).document,
      )
    }
  }
})

test('unsafe aggregation candidates explain their boundary without opening the host', () => {
  let calls = 0
  const ports = {
    poll: rows.port('query', {}, 1, () => {
      calls++
      return (n: unknown) => n
    }),
  }
  const inspect = (p: Operand) => {
    const xs = c.filter(fleet, p)
    const decision = report(fields({ n: c.count(xs), s: c.sum(xs, hp) }), { ports })
    decision.plan.explain()
    return decision.reason
  }
  assert.equal(inspect(rows.op('poll', hp)), 'host read')
  assert.equal(inspect(compare.above(hp, rows.read<number>('tick'))), 'non-local read')
  assert.equal(inspect(compare.above(math.squareRoot(hp), 0)), 'versioned call')
  assert.equal(inspect(compare.above(math.divide(1, hp), 0)), 'filter may fail')
  assert.equal(calls, 0)
  assert.equal(
    report(fields({ n: c.count(living), s: c.sum(fleet, hp) })).reason,
    'different sources or filters',
  )
  assert.equal(
    report(fields({ n: c.count(living), s: c.reduce(living, 0, (a) => a) })).reason,
    'ordered fold',
  )
  assert.equal(
    report(fields({ n: c.count(living), s: c.sum(living, hp) }), {
      inputs: { fleet: z.array(z.object({ hp: z.number().optional() })) },
    }).reason,
    'filter may fail',
  )
})
