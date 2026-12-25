import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  atomic,
  reject,
  store,
  compileGame,
  component,
  despawn,
  entity,
  event,
  game,
  increment,
  records,
  ref,
  rows as a,
  spawn,
  targeted,
  when,
} from '../packages/engine/src/composition/index.js'
import { quantity } from '../packages/engine/src/units/index.js'

const input = a.read('input'),
  power = a.field('power'),
  lane = a.field('lane')
const summary = {
  n: a.count(),
  hp: a.sum(power),
  least: a.min(power),
  best: a.max(power),
  mean: a.avg(power),
  values: a.distinct(power),
}
const strength = a.pipe(input, a.reduce(a.sum(power)))
const units = Array.from({ length: 5000 }, (_, id) => ({ id, lane: id % 100, power: id % 17 }))
test('one changed field touches one row, skips unrelated writes and retracts cached contributions on removal', () => {
  const initial = structuredClone(units)
  const table = a.track(initial)
  const query = a.compileQuery({ value: a.pipe(input, a.groupBy({ lane }, summary)) })
  const live = query.materialize(table)
  assert.deepEqual(live.statistics(), { scanned: 5000, affected: 100, updated: 5000, groups: 100 })
  initial[0].power = 300
  const before = live.read() as { hp: number }[]
  assert.equal(table.get(0)?.power, 0)
  assert.throws(() => {
    before[0].hp = 1
  })
  const notices: unknown[] = []
  live.subscribe((change) => notices.push(change))
  assert.equal(
    table.commit([
      { id: 0, patch: { power: 20 } },
      { id: 0, patch: { power: 0 } },
    ]),
    0,
  )
  assert.equal(table.commit([{ id: 2, patch: { cosmetic: 'red' } }]), 1)
  assert.equal(live.revision, 1)
  assert.equal(live.statistics().scanned, 5000)
  assert.equal(
    table.commit([
      { id: 0, patch: { power: 5 } },
      { id: 0, patch: { power: 8, lane: 1 } },
    ]),
    2,
  )
  assert.deepEqual(live.statistics(), { scanned: 5001, affected: 102, updated: 5001, groups: 100 })
  assert.equal(notices.length, 1)
  table.commit([{ remove: 0 }])
  assert.equal(live.statistics().scanned, 5001)
  assert.deepEqual(live.read(), query.read(units.slice(1)))
  assert.equal(notices.length, 2)
  live.dispose()
  assert.throws(() => live.read(), /Inactive/)
  table.dispose()
  assert.throws(() => table.commit([]), /Inactive/)
})

test('randomized inserts, moves, deletes and reinsertions agree with the full plan including ties and distinct order', () => {
  let seed = 970
  const random = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
  const data = new Map(units.slice(0, 70).map((row) => [row.id, row]))
  const table = a.track([...data.values()])
  const aggregate = a.pipe(
    input,
    a.where(a.op('lt', 0, power)),
    a.project({ lane, power }),
    a.groupBy({ lane, band: a.op('mod', power, 3) }, summary),
  )
  const sorted = a.pipe(aggregate, a.sortBy(a.desc('hp')))
  const views = [
    aggregate,
    sorted,
    a.pipe(sorted, a.limit(5)),
    a.pipe(sorted, a.first()),
    a.pipe(input, a.summarize(summary)),
    strength,
  ].map((value) => {
    const plan = a.compileQuery({ value }, { fuse: false })
    return { plan, live: plan.materialize(table) }
  })
  for (let i = 0; i < 300; i++) {
    const edits: a.RowEdit[] = []
    for (let j = 0; j < 1 + (i % 4); j++) {
      const id = random(98)
      const row = { id, lane: random(10), power: random(15) - 1 }
      if (data.has(id) && random(4) === 0) {
        data.delete(id)
        edits.push({ remove: id })
        if (random(2)) continue
      }
      edits.push(data.has(id) ? { id, patch: row } : { insert: row })
      data.set(id, row)
    }
    table.commit(edits)
    for (const { plan, live } of views)
      assert.deepEqual(live.read(), plan.read([...data.values()]), 'batch ' + i)
  }
})

test('flatMap maintains occurrence order, including a new first occurrence after deletion', () => {
  const table = a.track([
    { id: 'a', tags: [null, 4, '4'] },
    { id: 'b', tags: [true, 4, null] },
  ])
  const live = a
    .compileQuery({
      value: a.pipe(input, a.flatMap(a.field('tags')), a.reduce(a.distinct(a.read('row')))),
    })
    .materialize(table)
  assert.deepEqual(live.read(), [null, 4, '4', true])
  table.commit([{ id: 'a', patch: { tags: ['4'] } }])
  assert.deepEqual(live.read(), ['4', true, 4, null])
  table.commit([{ remove: 'b' }, { remove: 'a' }])
  assert.deepEqual(live.read(), [])
})

test('invalid batches leave every reader at the previous version, delivery occurs after all views install', () => {
  const table = a.track(
    [
      { key: 1, power: 1 },
      { key: '1', power: 2 },
    ],
    'key',
  )
  const count = a.compileQuery({ value: a.pipe(input, a.reduce(a.count())) }).materialize(table)
  const sum = a.compileQuery({ value: strength }).materialize(table)
  const calls: unknown[] = []
  count.subscribe(() => calls.push([sum.read(), table.size]))
  table.subscribe((batch) => calls.push(batch.changes.map((c) => c.fields)))
  for (const edits of [
    [{ insert: { key: 2, power: quantity('m', 3) } }],
    [{ id: 1, patch: { power: 4 } }, { remove: 4 }],
    [{ insert: { key: 1 } }],
    [{ id: 1, patch: { key: 2 } }],
  ])
    assert.throws(() => table.commit(edits as a.RowEdit[]))
  assert.equal(count.read(), 2)
  assert.equal(sum.read(), 3)
  assert.equal(table.revision, 0)
  assert.deepEqual(calls, [])
  table.commit([{ insert: { key: 2, power: 4 } }], 0)
  assert.deepEqual(calls, [[7, 3], [['key', 'power']]])
  assert.throws(() => table.commit([], 0), /Stale/)
  const stop = sum.subscribe(() => table.commit([]))
  assert.throws(() => table.commit([{ id: 1, patch: { power: 3 } }]), /Reentrant/)
  assert.equal(sum.read(), 9)
  stop()
  table.dispose()
  assert.throws(() => sum.read(), /Inactive/)
})

test('floating point cancellation, empty groups, units and unsupported plans have explicit semantics', () => {
  const table = a.track([
    { id: 0, power: 1e16 },
    { id: 1, power: 1 },
    { id: 2, power: -1e16 },
  ])
  const plan = a.compileQuery({ value: strength })
  const sum = plan.materialize(table)
  assert.equal(sum.read(), 1)
  assert.equal(plan.read([1e16, 1, -1e16].map((power) => ({ power }))), 1)
  table.commit([{ remove: 0 }, { remove: 2 }, { id: 1, patch: { power: Number.MIN_VALUE } }])
  assert.equal(sum.read(), Number.MIN_VALUE)
  table.commit([{ id: 1, patch: { power: quantity('kg', 3) } }])
  assert.deepEqual(sum.read(), quantity('kg', 3))
  table.commit([{ remove: 1 }])
  assert.equal(sum.read(), 0)
  for (const value of [
    a.pipe(input, a.reduce(a.fold(0, power))),
    a.pipe(input, a.reduce(a.sum(a.read('tick')))),
    a.pipe(input, a.reduce(a.sum(a.op('length', input)))),
  ]) {
    assert.throws(() => a.compileQuery({ value }).materialize(table), /fold|Non-local/)
  }
})

test('record command journals publish once, undo failed batches and detach with the session', () => {
  const book = a.rules(
    records('Defense', 1, z.object({ units: z.array(z.object({ id: z.number(), power: z.number() })) })),
  )
  const row = a.get(a.read('state.units'), 0)
  const plan = compileGame(
    book.declare(
      { units: [{ id: 1, power: 10 }] },
      {
        data: {},
        views: {},
        guards: { update: a.op('lte', 0, input) },
        commands: {
          update: [a.patch('units', row, { power: 2 }), a.patch('units', row, { power: input })],
          add: [a.insert('units', a.fields({ id: input, power: 4 }))],
          fail: [a.patch('units', row, { power: 99 }), a.insert('units', a.fields({ id: 1, power: 0 }))],
          remove: [a.remove('units', row)],
        },
      },
    ),
    { processors: [book] },
  )
  const run = plan.create()
  const session = run.processor(book)
  const table = session.track('units')
  const sum = a.compileQuery({ value: strength }).materialize(table)
  assert.equal(session.command('update', -1), false)
  assert.equal(session.command('update', 6), true)
  assert.equal(sum.read(), 6)
  assert.equal(sum.statistics().scanned, 2)
  assert.throws(() => session.command('fail'), /Duplicate/)
  assert.deepEqual(session.state.units, [{ id: 1, power: 6 }])
  assert.equal(table.revision, 1)
  session.command('add', 2)
  assert.equal(sum.read(), 10)
  session.command('remove')
  assert.equal(sum.read(), 4)
  run.dispose()
  assert.throws(() => sum.read(), /Inactive/)
})

test('ECS projection tracks visible component writes and committed membership changes', () => {
  const knight = (name: string) =>
    entity(
      name,
      component('Power', 10),
      component('Armor', 5),
      when(targeted(event('gain')), increment('Power', 1)),
      when(targeted(event('equip')), increment('Armor', 2)),
    )
  const run = compileGame(game(knight('Alpha'), knight('Hidden'))).create()
  const table = run.track({ power: ref('Power') }, (id) => id !== 'Hidden')
  const sum = a.compileQuery({ value: strength }).materialize(table)
  run.send('gain', 1, 'Hidden')
  run.send('equip', 1, 'Alpha')
  assert.equal(table.revision, 0)
  run.send('gain', 1, 'Alpha')
  assert.equal(sum.read(), 11)
  assert.equal(sum.statistics().scanned, 2)
  assert.ok(!run.edit(spawn(knight('Alpha'))).ok)
  assert.equal(table.revision, 1)
  assert.ok(run.edit(spawn(knight('Beta'))).ok)
  assert.equal(sum.read(), 21)
  assert.ok(run.edit(despawn('Alpha')).ok)
  assert.equal(sum.read(), 10)
  assert.equal(sum.statistics().scanned, 3)
  run.dispose()
  assert.throws(() => sum.read(), /Inactive/)
})

test('atomic rejection and checkpoint rollback cannot leak tentative ECS updates', () => {
  const hero = entity(
    'Hero',
    component('Power', 5),
    when(event('cancel'), atomic(increment('Power', 2), reject('attack.cancelled'))),
    when(event('grow'), increment('Power', 3)),
  )
  const run = compileGame(game(hero)).create()
  const saved = run.snapshot()
  const source = run.track({ power: ref('Power') }, () => true)
  const live = a.compileQuery({ value: strength }).materialize(source)
  assert.throws(() => run.send('cancel'))
  assert.equal(source.revision, 0)
  assert.equal(live.read(), 5)
  run.send('grow')
  assert.equal(live.read(), 8)
  assert.ok(run.rollback(saved).ok)
  assert.throws(() => live.read(), /Inactive/)
  run.dispose()
})

test('stored ECS fields and projected units follow the same change source', () => {
  const item = entity(
    'Hammer',
    component('Mass', { type: 'number', unit: 'kg', default: 3 }),
    component('Owner', { type: 'string', default: 'Amy' }),
  )
  const run = compileGame(game(item)).create()
  const source = run.track({ lane: ref('Owner'), power: ref('Mass') }, () => true)
  const live = a
    .compileQuery({ value: a.pipe(input, a.groupBy({ lane }, { total: a.sum(power) })) })
    .materialize(source)
  assert.ok(run.edit(store(ref('Hammer', 'Owner'), 'Ben')).ok)
  assert.deepEqual(live.read(), [{ lane: 'Ben', total: quantity('kg', 3) }])
  assert.equal(live.statistics().scanned, 2)
  run.dispose()
})

test('both halves of a record tick coalesce into a single published revision', () => {
  const book = a.rules(
    records('Line', 1, z.object({ units: z.array(z.object({ id: z.number(), power: z.number() })) })),
  )
  const row = a.get(a.read('state.units'), 0)
  const plan = compileGame(
    book.declare(
      { units: [{ id: 1, power: 1 }] },
      {
        data: {},
        views: {},
        commands: {},
        clock: {
          interval: 10,
          active: true,
          before: [a.patch('units', row, { power: 5 })],
          after: [a.patch('units', row, { power: a.read('tick') })],
        },
      },
    ),
    { processors: [book] },
  )
  const run = plan.create()
  const session = run.processor(book)
  const live = a.compileQuery({ value: strength }).materialize(session.track('units'))
  const seen: unknown[] = []
  live.subscribe(() => seen.push(live.read()))
  session.step()
  session.step()
  assert.deepEqual(seen, [10, 20])
  assert.equal(live.statistics().scanned, 3)
  run.dispose()
})

test('tracking declines a replaceable table at registration and leaves the command usable', () => {
  const book = a.rules(records('Fleet', 1, z.object({ ships: z.array(z.object({ id: z.number() })) })))
  const plan = compileGame(
    book.declare(
      { ships: [{ id: 1 }] },
      {
        data: {},
        views: {},
        commands: { clear: [a.set('ships', a.op('array'))] },
      },
    ),
    { processors: [book] },
  )
  const run = plan.create()
  const session = run.processor(book)
  assert.throws(() => session.track('ships'), /row edits/)
  session.command('clear')
  assert.deepEqual(session.state.ships, [])
  run.dispose()
})
