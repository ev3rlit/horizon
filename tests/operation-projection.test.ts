import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows } from '../packages/engine/src/composition/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  fields,
  field,
  inputs,
  math,
  type Operand,
} from '../packages/engine/src/operation/index.js'
import { diagnostics, type Inspection } from '../packages/engine/src/operation/optimizer.js'
import { problem, value } from './support/operation.js'

const schemas = {
  fleet: z.array(
    z.object({ id: z.number(), lane: z.number(), hp: z.number(), armor: z.number(), fuel: z.number() }),
  ),
}
const { fleet } = inputs(schemas)
const active = c.filter(fleet, compare.above(field('fuel'), 0))
const mapped = c.map(
  active,
  fields({ route: field('lane'), amount: field('hp'), defense: field('armor') }),
)
const totals = c.groupBy(
  mapped,
  { lane: field('route') },
  { health: (g) => c.sum(g, field('amount')), n: c.count },
)
const top = c.first(c.sortBy(totals, c.desc('health')))
const data = [
  { id: 0, lane: 1, hp: 3, armor: 5, fuel: 1 },
  { id: 1, lane: 2, hp: 3, armor: 2, fuel: 1 },
]
function inspect(expr: Operand, project = true) {
  const results: Parameters<NonNullable<Inspection['report']>>[0][] = []
  const options = {
    inputs: schemas,
    [diagnostics]: { project, report: (d: (typeof results)[number]) => results.push(d) },
  }
  const plan = value(compile(expr, options))
  return { plan, choice: results.find((d) => d.rule === 'select-columns')! }
}
test('retain filter, group, measure and stable ordering while projecting away an unused column', () => {
  const { plan, choice } = inspect(top)
  const control = inspect(top, false).plan
  assert.deepEqual(value(compile(top, { inputs: schemas })).explain(), plan.explain())
  assert.deepEqual(plan.document, control.document)
  assert.deepEqual(choice.columns, ['fuel', 'lane', 'hp'])
  assert.equal(choice.reason, 'inline numeric projection')
  assert.deepEqual(plan.explain().incremental.fleet, {
    eligible: true,
    dependencies: ['lane', 'hp', 'fuel'],
  })
  const table = rows.track(data)
  const live = value(plan.open({ inputs: { fleet: table } }))
  const before = live.statistics().scanned
  assert.deepEqual(live.read(), { lane: 1, health: 3, n: 1 })
  table.commit([{ id: 0, patch: { armor: 8 } }])
  assert.equal(live.statistics().scanned, before)
  assert.throws(() => table.commit([{ id: 0, patch: { armor: 'invalid' } }]))
  assert.equal(table.revision, 1)
  table.commit([{ id: 0, patch: { fuel: 0 } }])
  assert.deepEqual(live.read(), { lane: 2, health: 3, n: 1 })
  table.commit([{ id: 0, patch: { lane: 2, fuel: 1 } }])
  assert.deepEqual(live.read(), { lane: 2, health: 6, n: 2 })
  assert.deepEqual(
    live.read(),
    value(execute(control, { inputs: { fleet: [table.get(0), table.get(1)] as typeof data } })),
  )
  table.dispose()
})

test('projection cannot discard parse errors, failing expressions or dynamic reads', () => {
  const narrowed = inspect(c.sum(mapped, field('amount'))).plan
  assert.deepEqual(
    problem(execute(narrowed, { inputs: { fleet: [{ ...data[0], armor: NaN }] } })).path,
    ['inputs', 'fleet', 0, 'armor'],
  )
  const failing = c.map(fleet, fields({ hp: field('hp'), unused: math.divide(1, field('id')) }))
  const { plan, choice } = inspect(c.sum(failing, field('hp')))
  assert.match(choice.reason, /may fail/)
  assert.deepEqual(problem(execute(plan, { inputs: { fleet: data } })).context.rows, [0])
  const dynamic = c.sum(mapped, rows.op('lookup', rows.read('row'), rows.op('concat', 'am', 'ount')))
  const test = inspect(dynamic)
  assert.match(test.choice.reason, /dynamic/)
  assert.equal(value(execute(test.plan, { inputs: { fleet: data } })), 6)
  const invalid = compile(c.sum(mapped, field('typo')), { inputs: schemas })
  assert.equal(problem(invalid).code, 'records.field')
})

test('a declared column omitted by the parser must still fail on unused and skipped reads', () => {
  const key = '__proto__'
  const schema = { fleet: z.array(z.object({ hp: z.number(), [key]: z.number() })) }
  const { fleet } = inputs(schema)
  const binding = { inputs: { fleet: [{ hp: 4, [key]: 3 }] } }
  const projected = c.map(fleet, fields({ amount: field('hp'), extra: field(key) }))
  for (const expression of [c.sum(projected, field('amount')), c.limit(c.map(fleet, field(key)), 0)]) {
    const control = {
      inputs: schema,
      optimize: { fuse: false },
      [diagnostics]: { project: false },
    }
    const expected = problem(execute(value(compile(expression, control)), binding))
    assert.match(expected.message ?? '', /Missing field or key __proto__/)
    assert.deepEqual(expected.context.rows, [0])
    const optimized = value(compile(expression, { inputs: schema }))
    assert.deepEqual(problem(execute(optimized, binding)), expected)
  }
})
