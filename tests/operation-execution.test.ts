import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rows as r } from '../packages/engine/src/composition/index.js'
import { quantity } from '../packages/engine/src/units/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  lookup,
  math,
  type CompileOptions,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { mulberry, value, problem } from './support/operation.js'

const loose = { rows: z.array(z.looseObject({})) }
const { rows } = inputs(loose) as { rows: Operation<any[]> }
const region = field('region'),
  power = field('power')
type Row = Record<string, unknown>

/** Every combination of the transformations, the plain one first. */
const modes: CompileOptions['optimize'][] = Array.from({ length: 8 }, (_, bits) => ({
  fuse: !!(bits & 1),
  fold: !!(bits & 2),
  share: !!(bits & 4),
}))
/** Read the same calculation through the existing query compiler. */
const existing = (operation: r.Value) =>
  r.compileQuery({ value: JSON.parse(JSON.stringify(operation).replaceAll('input.rows', 'input')) })

const attacks: Row[] = [
  { region: 'West', power: 3 },
  { region: 'East', power: 2 },
  { region: 'East', power: 1 },
  { region: 'Hidden', power: 0 },
]
const living = c.filter(rows, compare.above(power, 0))
const measures = {
  count: c.count,
  total: (group: Operation<any[]>) => c.sum(group, power),
  smallest: (group: Operation<any[]>) => c.min(group, power),
  largest: (group: Operation<any[]>) => c.max(group, power),
  mean: (group: Operation<any[]>) => c.avg(group, (row) => lookup(row, 'power')),
  powers: (group: Operation<any[]>) => c.distinct(group, power),
}

test('each collection operation agrees with the existing query on values, order and types', () => {
  const samples: Row[][] = [
    [],
    attacks,
    [...attacks].reverse(),
    [1, '1', 'a,b', true, null, 'constructor'].flatMap((region) => [
      { region, power: 1 },
      { region, power: 3 },
    ]),
  ]
  const digits = c.reduce(rows, 0, (total, row) =>
    math.add(math.multiply(total, 10), lookup(row, 'power')),
  )
  const pairs: [Operation, r.Value][] = [
    [
      c.sortBy(c.groupBy(living, { region }, measures), c.desc('total'), c.asc('smallest')),
      r.pipe(
        r.read('input'),
        r.where(r.op('lt', 0, power)),
        r.groupBy(
          { region },
          {
            count: r.count(),
            total: r.sum(power),
            smallest: r.min(power),
            largest: r.max(power),
            mean: r.avg(power),
            powers: r.distinct(power),
          },
        ),
        r.sortBy(r.desc('total'), r.asc('smallest')),
      ),
    ],
    [
      c.groupBy(rows, { region, odd: math.remainder(power, 2) }, { n: c.count }),
      r.groupBy({ region, odd: r.op('mod', power, 2) }, { n: r.count() })(r.read('input')),
    ],
    [
      c.summarize(rows, measures),
      r.summarize({
        count: r.count(),
        total: r.sum(power),
        smallest: r.min(power),
        largest: r.max(power),
        mean: r.avg(power),
        powers: r.distinct(power),
      })(r.read('input')),
    ],
    [digits, r.reduce(r.fold(0, r.op('add', r.op('mul', r.read('acc'), 10), power)))(r.read('input'))],
    [c.first(c.limit(rows, 2)), r.pipe(r.read('input'), r.limit(2), r.first())],
    [
      c.flatMap(rows, (row) => c.map(c.range(0, lookup(row, 'power')), (n) => n)),
      r.flatMap(r.op('range', 0, power))(r.read('input')),
    ],
    [
      c.some(rows, compare.equals(region, 'East')),
      r.select('some', r.read('input'), 'row', r.eq(region, 'East')),
    ],
  ]
  for (const [operation, before] of pairs)
    for (const optimize of modes) {
      const plan = value(compile(operation, { inputs: loose, optimize }))
      for (const data of samples)
        assert.deepEqual(value(execute(plan, { inputs: { rows: data } })), existing(before).read(data))
    }
})

test('empty input, cancellation, units and large ranges follow the documented results', () => {
  const run = (operation: Operation, data: Row[]) =>
    execute(value(compile(operation, { inputs: loose })), { inputs: { rows: data } })
  const all = fields({
    n: c.count(rows),
    sum: c.sum(rows, power),
    avg: c.avg(rows, power),
    min: c.min(rows, power),
    max: c.max(rows, power),
    kinds: c.distinct(rows, power),
    groups: c.groupBy(rows, { power }, { n: c.count }),
    first: c.first(rows),
  })
  assert.deepEqual(value(run(all, [])), {
    n: 0,
    sum: 0,
    avg: null,
    min: null,
    max: null,
    kinds: [],
    groups: [],
    first: null,
  })
  const powers = (...list: unknown[]) => list.map((power) => ({ power }))
  assert.equal(value(run(c.sum(rows, power), powers(1e16, 1, -1e16))), 1)
  assert.deepEqual(
    value(run(c.sum(rows, power), powers(quantity('m', 2), quantity('m', 3)))),
    quantity('m', 5),
  )
  assert.match(
    problem(run(c.sum(rows, power), powers(quantity('m', 2), quantity('kg', 3)))).message!,
    /Mixed units/,
  )
  assert.match(problem(run(c.range(0, 1e9), [])).message!, /too long/)
  const several = () =>
    c.groupBy(rows, { region }, { ratio: (group) => math.divide(c.sum(group, power), c.count(group)) })
  assert.throws(several, /map after grouping/)
})

test('the first failure in authored order is reported under every optimization, with its rows', () => {
  // Combined into one pass, row 0 would fail in the sum before row 1 fails in the map.
  const mapped = c.map(rows, fields({ power: math.squareRoot(power), name: field('name') }))
  const total = c.sum(mapped, math.squareRoot(field('name')))
  const data = [
    { power: 4, name: -1 },
    { power: -4, name: 1 },
  ]
  const seen = modes.map((optimize) =>
    problem(execute(value(compile(total, { inputs: loose, optimize })), { inputs: { rows: data } })),
  )
  for (const error of seen) assert.deepEqual(error, seen[0])
  assert.equal(seen[0].code, 'math.negativeRoot')
  assert.deepEqual(seen[0].path, ['args', 0, 'from', 'by', 'fields', 'power'])
  assert.deepEqual(seen[0].context.rows, [1])
  // A constant that would fail is not evaluated before its branch is chosen.
  const guarded = c.map(rows, r.choose(compare.above(power, 0), math.divide(1, 0), 0))
  const plan = value(compile(guarded, { inputs: loose }))
  assert.deepEqual(value(execute(plan, { inputs: { rows: [{ power: 0 }] } })), [0])
  const failed = problem(execute(plan, { inputs: { rows: [{ power: 0 }, { power: 1 }] } }))
  assert.deepEqual([failed.path, failed.context.rows], [['by', 'args', 1], [1]])
})

test('random edits give the same result through changes, full evaluation and a new execution', () => {
  const total = c.sum(living, power)
  const operations: [Operation, 'incremental' | 'full', RegExp?][] = [
    [total, 'incremental'],
    [c.sortBy(c.groupBy(living, { region }, measures), c.desc('total'), c.asc('region')), 'incremental'],
    [
      c.reduce(rows, 0, (sum, row) => math.add(math.multiply(sum, 0.5), lookup(row, 'power'))),
      'full',
      /fold/,
    ],
    [c.map(living, power), 'full', /aggregate/],
    [c.sum(c.filter(rows, compare.above(power, r.read<number>('tick'))), power), 'full', /Non-local/],
    [fields({ total, best: c.max(rows, power) }), 'full', /aggregate/],
  ]
  const random = mulberry(73)
  const table = r.track([], 'id')
  const plans = operations.map(([operation]) => value(compile(operation, { inputs: loose })))
  const sessions = plans.map((plan) => value(plan.open({ inputs: { rows: table } })))
  sessions.forEach(({ mode }, i) => {
    assert.equal(mode.kind, operations[i][1])
    if (operations[i][2]) assert.match(mode.reason!, operations[i][2]!)
  })
  const mirror = new Map<number, Row>()
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)]
  for (let step = 0; step < 150; step++) {
    const edits: r.RowEdit[] = []
    for (let n = 0; n <= random() * 3; n++) {
      const ids = [...mirror.keys()]
      const roll = random()
      if (roll < 0.45 || !ids.length) {
        const id = Math.floor(random() * 40)
        if (mirror.has(id)) continue
        const row = { id, region: pick(['West', 'East', 'North']), power: Math.floor(random() * 5) }
        mirror.set(id, row)
        edits.push({ insert: row })
      } else if (roll < 0.65) {
        const id = pick(ids)
        mirror.delete(id)
        edits.push({ remove: id })
      } else {
        const id = pick(ids)
        const patch = pick<Row>([
          { power: Math.floor(random() * 5) },
          { region: pick(['West', 'East']) },
          { note: step },
        ])
        mirror.set(id, { ...mirror.get(id), ...patch })
        edits.push({ id, patch })
      }
    }
    table.commit(edits)
    const data = [...mirror.values()]
    plans.forEach((plan, i) =>
      assert.deepEqual(sessions[i].read(), value(execute(plan, { inputs: { rows: data } }))),
    )
  }
  const before = sessions[0].statistics()
  const [id] = mirror.keys()
  table.commit([{ id, patch: { note: 'unrelated' } }])
  assert.deepEqual(sessions[0].statistics(), before)
  assert.equal(before.evaluations, 0)
})

test('a refused edit leaves the table and every session at the last good result', () => {
  const schemas = { ships: z.array(z.object({ id: z.string(), hp: z.number() })) }
  const { ships } = inputs(schemas)
  const total = value(compile(c.sum(ships, math.squareRoot(field('hp'))), { inputs: schemas }))
  const list = value(compile(c.map(ships, math.squareRoot(field('hp'))), { inputs: schemas }))
  const table = r.track([{ id: 'a', hp: 4 }])
  const sum = value(total.open({ inputs: { ships: table } }))
  const roots = value(list.open({ inputs: { ships: table } }))
  const heard: unknown[] = []
  sum.subscribe((now, before) => heard.push([before, now]))
  roots.subscribe((now) => heard.push(now))
  const refused = (hp: unknown) => {
    try {
      table.commit([{ insert: { id: 'b', hp } }])
    } catch (error) {
      return (error as { data: ReturnType<typeof problem> }).data
    }
    assert.fail('expected a refusal')
  }
  assert.deepEqual(refused('4').path, ['inputs', 'ships', 'b', 'hp'])
  const root = refused(-1)
  assert.equal(root.code, 'math.negativeRoot')
  assert.deepEqual([root.path, root.context.rows], [['args', 0, 'metrics', 'result', 'value'], [1]])
  assert.deepEqual([table.revision, sum.read(), roots.read(), heard], [0, 2, [2], []])

  // One listener that throws neither hides the change nor runs it twice.
  let calls = 0
  const stop = sum.subscribe(() => {
    calls++
    throw Error('display closed')
  })
  assert.throws(() => table.commit([{ insert: { id: 'b', hp: 9 } }]), /display closed/)
  assert.deepEqual([table.revision, calls, sum.read(), roots.read()], [1, 1, 5, [2, 3]])
  assert.deepEqual(heard, [
    [2, 5],
    [2, 3],
  ])
  stop()
  // An edit without effect on the result is silent.
  table.commit([{ id: 'a', patch: { note: 1 } }])
  assert.equal(heard.length, 2)
  roots.dispose()
  table.commit([{ remove: 'b' }])
  assert.deepEqual(heard.at(-1), [5, 2])
  table.dispose()
  assert.throws(() => sum.read(), /ended/)
  assert.equal(problem(sum.refresh()).code, 'operation.closed')
  assert.equal(problem(total.open({ inputs: { ships: table } })).message, 'Inactive change source')
})

test('contexts are checked by name, kind and number of changing tables', () => {
  const schemas = {
    ships: z.array(z.object({ id: z.string(), hp: z.number() })),
    bonus: z.number(),
    crew: z.array(z.object({ id: z.string() })),
  }
  const { ships, bonus, crew } = inputs(schemas)
  const strength = math.add(math.multiply(c.sum(ships, field('hp')), bonus), c.count(crew))
  const plan = value(compile(strength, { inputs: schemas }))
  const ship = [{ id: 'a', hp: 3 }]
  assert.deepEqual(problem(plan.open({ inputs: { ships: ship, bonus: 2 } as never })).path, [
    'inputs',
    'crew',
  ])
  assert.deepEqual(
    problem(plan.open({ inputs: { ships: ship, bonus: 2, crew: [], gold: 1 } as never })).path,
    ['inputs', 'gold'],
  )
  const table = r.track(ship)
  const two = problem(plan.open({ inputs: { ships: table, bonus: 2, crew: r.track([]) } }))
  assert.deepEqual([two.code, two.path], ['operation.source', ['inputs', 'crew']])
  assert.equal(
    problem(plan.open({ inputs: { ships: ship, bonus: table, crew: [] } })).code,
    'operation.source',
  )
  let factor = 2
  const session = value(
    plan.open({ inputs: { ships: table, bonus: () => factor, crew: [{ id: 'x' }] } }),
  )
  assert.equal(session.read(), 7)
  table.commit([{ id: 'a', patch: { hp: 5 } }])
  assert.equal(session.read(), 11)
  factor = 3
  assert.equal(session.read(), 11)
  const heard: number[] = []
  session.subscribe((now) => {
    heard.push(now)
    assert.equal(problem(session.refresh()).code, 'operation.reentrant')
  })
  assert.equal(value(session.refresh()), 16)
  assert.deepEqual(heard, [16])

  // A result never aliases what the caller goes on editing.
  const copy = value(compile(ships, { inputs: schemas }))
  const mine = [{ id: 'a', hp: 1 }]
  const result = value(execute(copy, { inputs: { ships: mine, bonus: 0, crew: [] } }))
  mine[0].hp = 9
  assert.deepEqual(result, [{ id: 'a', hp: 1 }])
  assert.ok(Object.isFrozen(result[0]))
})
