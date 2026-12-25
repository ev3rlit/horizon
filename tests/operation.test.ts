import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  algebra,
  increment,
  multiply as multiplyExpression,
  primitive,
  rows,
} from '../packages/engine/src/composition/index.js'
import {
  collection,
  compare,
  compile,
  curry,
  execute,
  field,
  fields,
  inputs,
  invoke,
  lambda,
  list,
  logic,
  profile,
  lookup,
  math,
  partial,
  pipe,
  type Declaration,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { problem, value } from './support/operation.js'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number() })) }
const { fleet } = inputs(schemas)

const hp = field<number>('hp')
const alive = compare.above(hp, 0)
const direct = collection.sum(collection.map(collection.filter(fleet, alive), fields({ hp })), hp)
const A = [
  { id: 'a', hp: 12 },
  { id: 'b', hp: 0 },
  { id: 'c', hp: 8 },
]
const B = [{ id: 'd', hp: 5 }]

test('one plan reads the living health of two worlds without sharing state', () => {
  const plan = value(compile(direct, { inputs: schemas }))
  const table = rows.track(A)
  const a = value(plan.open({ inputs: { fleet: table } }))
  const b = value(plan.open({ inputs: { fleet: B } }))
  assert.deepEqual([a.read(), b.read()], [20, 5])
  assert.equal(a.mode.kind, 'incremental')
  assert.equal(a.statistics().scanned, 3)
  const before = b.statistics()
  table.commit([{ id: 'b', patch: { hp: 4 } }])
  assert.deepEqual([a.read(), b.read()], [24, 5])
  assert.equal(a.statistics().scanned, 4)
  assert.deepEqual(b.statistics(), before)
  a.dispose()
  a.dispose()
  assert.throws(() => a.read(), /ended/)
  assert.equal(value(b.refresh()), 5)

  const missing = problem(execute(plan, { inputs: { fleet: [{ id: 'x' }] as never } }))
  assert.deepEqual(missing.path, ['inputs', 'fleet', 0, 'hp'])
  assert.equal(b.read(), 5)
})

test('every way of writing the calculation gives one document', () => {
  const piped = pipe(
    fleet,
    (source) => collection.filter(source, alive),
    (source) => collection.map(source, fields({ hp })),
    (source) => collection.sum(source, hp),
  )
  const living = lambda(['source', 'least'], ({ source, least }) =>
    collection.filter(source, compare.above(hp, least)),
  )
  const total = lambda(['source'], ({ source }) =>
    collection.sum(collection.map(source, fields({ hp })), hp),
  )
  const reused = pipe(
    fleet,
    (source) => invoke(living, source, 0),
    (source) => invoke(total, source),
  )
  const callback = collection.sum(
    collection.map(
      collection.filter(fleet, (ship) => compare.above(lookup(ship, 'hp'), 0)),
      (ship) => fields({ hp: lookup(ship, 'hp') }),
    ),
    (row) => lookup(row, 'hp'),
  )
  const curried = curry(living)(fleet)(0)
  const plan = value(compile(direct, { inputs: schemas }))
  const written: Operation[] = [piped, reused, callback, invoke(total, curried)]
  for (const item of written)
    assert.deepEqual(value(compile(item, { inputs: schemas })).document, plan.document)
  for (const copy of [JSON.parse(JSON.stringify(plan.document)), parse(stringify(plan.document))]) {
    const again = value(compile(copy as Declaration<number>, { inputs: schemas }))
    assert.deepEqual(again.document, plan.document)
    assert.equal(value(execute(again, { inputs: { fleet: A } })), 20)
  }
  // The same node language as rows, so the existing query runs it unchanged.
  const local = JSON.parse(JSON.stringify(plan.document.value).replaceAll('input.fleet', 'input'))
  assert.equal(rows.compileQuery({ value: local }).read(A), 20)
})

test('types follow the data through each step', () => {
  const twice = partial(
    lambda(['a', 'b'], ({ a, b }) => multiplyExpression(a, b)),
    2,
  )
  const doubled = collection.map(fleet, (ship) => invoke(twice, lookup(ship, 'hp')))
  const typed: Operation<number[]> = doubled
  const best = collection.max(typed)
  const checked: Operation<number | null> = best
  // @ts-expect-error A column that the schema does not have.
  const wrong = () => collection.map(fleet, (ship) => lookup(ship, 'shield'))
  // @ts-expect-error A test is not a number.
  const mixed = () => math.add(alive, 1)
  void [wrong, mixed]
  assert.equal(
    value(execute(value(compile(checked, { inputs: schemas })), { inputs: { fleet: A } })),
    24,
  )
  // A numeric function written for game rules also selects a row.
  const plan = value(compile(collection.map(collection.map(fleet, hp), twice), { inputs: schemas }))
  assert.deepEqual(value(execute(plan, { inputs: { fleet: A } })), [24, 0, 16])
})

test('declaring, saving and compiling read nothing, and running reads only the chosen branch', () => {
  let reads = 0,
    calls = 0
  const ports = {
    scout: rows.port('query', {}, 1, () => (id: unknown) => (calls++, id === 'a' ? 1 : 2)),
  }
  const context = {
    inputs: { fleet: () => (reads++, A) },
    tick: () => (reads++, 7),
  }
  const first = collection.first(fleet)
  const operation = logic.choose(
    compare.above(collection.count(fleet), 5),
    collection.map(fleet, (ship) => rows.op<number>('scout', lookup(ship, 'id'))),
    list(rows.op<number>('scout', rows.get(first, 'id')), rows.read<number>('tick')),
  )
  const plan = value(compile(operation, { inputs: schemas, ports }))
  JSON.stringify(plan.document)
  plan.explain()
  assert.deepEqual([reads, calls], [0, 0])
  const session = value(plan.open(context))
  assert.deepEqual(session.read(), [1, 7])
  assert.deepEqual([reads, calls], [2, 1])
  session.read()
  assert.deepEqual([reads, calls], [2, 1])
})

test('one plan serves a hundred inputs and never keeps a failed one', () => {
  let bound = 0
  const twice = primitive({
    id: 'test.twice',
    version: 1,
    parameters: ['value'],
    options: z.null(),
    bind: () => (bound++, (value) => value * 2),
  })
  const operation = collection.sum(fleet, (ship) => math.apply(twice)(null, lookup(ship, 'hp')))
  const plan = value(compile(operation, { inputs: schemas, algebra: algebra(twice) }))
  const links = bound
  const hold = { rows: A }
  const session = value(plan.open({ inputs: { fleet: () => hold.rows } }))
  for (let i = 0; i < 100; i++) {
    hold.rows = [{ id: 'x', hp: i }]
    assert.equal(value(session.refresh()), i * 2)
    assert.equal(value(execute(plan, { inputs: { fleet: hold.rows } })), i * 2)
  }
  assert.equal(bound, links)
  hold.rows = [{ id: 'x', hp: 'full' as never }]
  assert.deepEqual(problem(session.refresh()).path, ['inputs', 'fleet', 0, 'hp'])
  assert.equal(session.read(), 198)
  hold.rows = B
  assert.equal(value(session.refresh()), 10)
  assert.equal(problem(compile(operation, { inputs: schemas })).code, 'operation.missing')
})

test('a wrong reference is refused before any input exists, with the place it was written', () => {
  const cases: [Operation, string, (string | number)[]][] = [
    [
      collection.filter(fleet, compare.above(rows.read('foe'), 0)),
      'operation.unbound',
      ['by', 'args', 1],
    ],
    [collection.count(rows.read('input.crew')), 'operation.input', ['args', 0, 'from']],
    [rows.read('input'), 'operation.input', []],
    [rows.read('state.gold'), 'operation.unbound', []],
    [rows.view('threat'), 'operation.unbound', []],
    [collection.map(fleet, field('shield')), 'records.field', ['by']],
    [
      collection.sum(collection.map(fleet, fields({ id: field('id') })), hp),
      'records.field',
      ['args', 0, 'metrics', 'result', 'value'],
    ],
    [collection.map(fleet, rows.op('sail', hp)), 'operation.failed', ['by']],
    [collection.map(fleet, rows.op('add', hp)), 'operation.failed', ['by']],
    [
      collection.map(fleet, { ...math.squareRoot(hp), version: 9 } as never),
      'operation.version',
      ['by'],
    ],
    [{ op: 'add', args: [1, { read: 5 }] } as never, 'schema.invalid', ['args', 1]],
  ]
  for (const [operation, code, path] of cases) {
    const error = problem(compile(operation, { inputs: schemas }))
    assert.deepEqual([error.code, error.path], [code, path], JSON.stringify(error))
    assert.equal(error.phase === 'compile' || error.phase === 'validation', true)
  }
  const unfilled = lambda(['x'], ({ x }) => collection.filter(fleet, compare.above(hp, x))).body
  assert.equal(problem(compile(unfilled, { inputs: schemas })).code, 'function.unbound')
  const document = (views: object, version = 1) =>
    ({ kind: 'operation', version, value: rows.view('a', rows.read('input')), views }) as never
  const link = (name: string) => rows.view(name, rows.read('input'))
  const cyclic = problem(compile(document({ a: link('b'), b: link('a') }), { inputs: schemas }))
  assert.deepEqual([cyclic.code, cyclic.path], ['operation.cycle', ['views', 'b']])
  assert.equal(problem(compile(document({}, 2))).code, 'operation.version')
  assert.equal(problem(compile(increment('gold', 1) as never)).code, 'operation.unsupported')
})

test('a function argument is never captured by a name inside the body', () => {
  const pairs = lambda(['least'], ({ least }) =>
    collection.count(collection.filter(fleet, compare.above(hp, least))),
  )
  // Both sides name their row "row". The argument means the outer one.
  const stronger = collection.map(fleet, invoke(pairs, hp))
  const callback = collection.map(fleet, (ship) =>
    collection.count(
      collection.filter(fleet, (other) => compare.above(lookup(other, 'hp'), lookup(ship, 'hp'))),
    ),
  )
  // Text is an operand of an operation, but never of a game expression.
  const twice = lambda(['n'], ({ n }) => multiplyExpression(n, 2))
  assert.throws(() => invoke(twice, 'two' as never))
  const plan = value(compile(stronger, { inputs: schemas }))
  assert.deepEqual(value(execute(plan, { inputs: { fleet: A } })), [0, 2, 1])
  assert.deepEqual(plan.document, value(compile(callback, { inputs: schemas })).document)
})

test('a collection used in several places is written and evaluated once', () => {
  let calls = 0
  const ports = { cost: rows.port('query', {}, 1, () => (n: unknown) => (calls++, Number(n))) }
  const living = collection.filter(fleet, compare.above(rows.op<number>('cost', hp), 0))
  const report = fields({
    ships: collection.count(living),
    mean: collection.avg(living, hp),
    // Without sharing, each row would evaluate the inner total again.
    share: collection.map(living, (ship) => math.divide(lookup(ship, 'hp'), collection.sum(living, hp))),
  })
  const shared = value(compile(report, { inputs: schemas, ports }))
  assert.deepEqual(Object.keys(shared.document.views), ['shared1', 'shared2'])
  const expected = { ships: 2, mean: 10, share: [0.6, 0.4] }
  assert.deepEqual(value(execute(shared, { inputs: { fleet: A } })), expected)
  assert.equal(calls, 3)
  const again = value(compile(shared.document, { inputs: schemas, ports }))
  assert.deepEqual(again.document, shared.document)
  assert.deepEqual(value(execute(again, { inputs: { fleet: A } })), expected)
  calls = 3
  const { optimizations } = shared.explain()
  assert.equal(optimizations.shared.shared1.length, 4)
  const plain = value(compile(report, { inputs: schemas, ports, optimize: { share: false } }))
  assert.deepEqual(plain.document.views, {})
  assert.deepEqual(value(execute(plain, { inputs: { fleet: A } })), expected)
  assert.ok(calls > 6)
})

test('explain and profile describe a plan without touching the running worlds', () => {
  const folded = collection.sum(fleet, math.multiply(hp, math.add(1, 1)))
  const plan = value(compile(folded, { inputs: schemas }))
  const report = plan.explain()
  assert.equal(report.optimizations.folded, 1)
  assert.deepEqual(report.incremental.fleet, { eligible: true, dependencies: ['hp'] })
  assert.deepEqual(report, JSON.parse(JSON.stringify(report)))
  const session = value(plan.open({ inputs: { fleet: A } }))
  const before = session.statistics()
  const measured = value(profile(plan, { inputs: { fleet: A } }, { runs: 5 }))
  assert.equal(measured.runs, 5)
  assert.equal(measured.statistics.scanned, 3)
  assert.ok(measured.milliseconds.median <= measured.milliseconds.slowest)
  assert.deepEqual(session.statistics(), before)
  assert.equal(problem(profile(plan, { inputs: { fleet: A } }, { runs: 0 })).code, 'operation.profile')
})

test('constants, local names and facets keep their meaning in the canonical form', () => {
  assert.equal(value(execute(value(compile(math.add(2, 3))), {})), 5)
  assert.equal(value(execute(value(compile(7)), {})), 7)
  const named = rows.letIn(
    'best',
    collection.max(fleet, hp),
    collection.map(fleet, math.subtract(rows.read<number>('best'), hp)),
  )
  const parts = rows.facet({
    worst: [rows.reduce(rows.min(hp))],
    gap: [() => named],
  })(fleet)
  const plan = value(compile(parts as Operation, { inputs: schemas }))
  assert.deepEqual(value(execute(plan, { inputs: { fleet: A } })), { worst: 0, gap: [0, 12, 4] })
  const again = value(compile(plan.document, { inputs: schemas }))
  assert.deepEqual(again.document, plan.document)
  // Repeating a value in itself grows without bound and is refused in time.
  let wide: Operation<number> = collection.sum(fleet, hp)
  for (let i = 0; i < 40; i++) wide = math.add(wide, wide)
  assert.equal(problem(compile(wide, { inputs: schemas })).code, 'declaration.limit')
})
