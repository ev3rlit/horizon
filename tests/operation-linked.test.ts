import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { rowsOf, type RowId } from '../packages/engine/src/composition/change-set.js'
import {
  collection as c,
  compile,
  execute,
  field,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { linkedTables } from '../packages/engine/src/operation/linked-tables.js'
import { mulberry, problem, value } from './support/operation.js'

const schemas = {
  arrivals: z.array(z.object({ id: z.string(), lane: z.string(), hull: z.string(), hp: z.number() })),
}
const { arrivals } = inputs(schemas)
const threat = c.groupBy(
  arrivals,
  { lane: field<string>('lane') },
  {
    n: c.count,
    hp: (group) => c.sum(group, field<number>('hp')),
  },
)
const plan = value(compile(threat, { inputs: schemas }))
const left = [
  { id: 'a', lane: 'north', hull: 'skiff' },
  { id: 'b', lane: 'south', hull: 'skiff' },
  { id: 'c', lane: 'north', hull: 'whale' },
]
const right = [
  { id: 'skiff', hp: 10 },
  { id: 'whale', hp: 70 },
]
const bindings = { left, right, foreignKey: 'hull', columns: { hp: 'hp' } }

function harbor() {
  const tables = linkedTables(bindings)
  const session = value(plan.open({ inputs: { arrivals: tables.joined } }))
  assert.equal(session.mode.kind, 'incremental')
  // Rejoin from the two installed inputs without using the reverse index.
  function verify() {
    const catalog = new Map(rowsOf(tables.right).map((row) => [row.id, row.hp]))
    const ships = schemas.arrivals.parse(
      rowsOf(tables.left).map((row) => ({ ...row, hp: catalog.get(row.hull) })),
    )
    assert.deepEqual(rowsOf(tables.joined), ships)
    const expected = [...new Set(ships.map((ship) => ship.lane))].map((lane) => {
      const matching = ships.filter((ship) => ship.lane === lane)
      return { lane, n: matching.length, hp: matching.reduce((sum, ship) => sum + ship.hp, 0) }
    })
    assert.deepEqual(session.read(), expected)
    assert.deepEqual(value(execute(plan, { inputs: { arrivals: ships } })), expected)
  }
  verify()
  return { tables, session, verify }
}

test('one coordinated edit visits overlapping ship and hull changes once and publishes only final totals', () => {
  const { tables, session, verify } = harbor()
  const ids: RowId[][] = []
  tables.joined.subscribe((set) => ids.push(set.changes.map((change) => change.id)))
  const published: unknown[] = []
  session.subscribe((now, before) => published.push([before, now]))
  const first = session.read()
  const before = session.statistics().scanned
  tables.commit({
    left: [
      { id: 'a', patch: { lane: 'south' } },
      { remove: 'b' },
      { id: 'c', patch: { hull: 'skiff' } },
    ],
    right: [{ id: 'skiff', patch: { hp: 13 } }, { remove: 'whale' }],
  })
  verify()
  assert.deepEqual(published, [
    [
      first,
      [
        { lane: 'south', n: 1, hp: 13 },
        { lane: 'north', n: 1, hp: 13 },
      ],
    ],
  ])
  assert.deepEqual(ids[0].sort(), ['a', 'b', 'c'])
  assert.equal(session.statistics().scanned - before, 2)
  tables.commit({
    left: [{ insert: { id: 'b', lane: 'south', hull: 'frigate' } }],
    right: [{ insert: { id: 'frigate', hp: 35 } }],
  })
  verify()
  tables.commit({ right: [{ id: 'frigate', patch: { hp: 41 } }] })
  verify()
  assert.deepEqual(ids.slice(1), [['b'], ['b']])
  assert.equal(published.length, 3)
  // An unreferenced catalog entry cannot affect the output.
  tables.commit({ right: [{ insert: { id: 'cargo', hp: 6 } }] })
  verify()
  assert.equal(ids.length, 3)
  assert.equal(published.length, 3)
  tables.dispose()
})

test('stale delivery, duplicate keys, missing references and invalid joined rows cannot partially commit', () => {
  assert.throws(() => linkedTables({ ...bindings, right: [] }))
  const { tables, session, verify } = harbor()
  const heard: unknown[] = []
  for (const source of [tables.left, tables.right, tables.joined])
    source.subscribe((set) => heard.push(set))
  session.subscribe((now) => heard.push(now))
  const edit = {
    left: [{ id: 'a', patch: { lane: 'south' } }],
    right: [{ id: 'skiff', patch: { hp: 12 } }],
  }
  const initial = tables.revision
  const revision = tables.commit(edit, initial)
  assert.equal(revision, initial + 1)
  verify()
  heard.length = 0
  const state = () => [
    tables.revision,
    session.read(),
    session.statistics(),
    ...[tables.left, tables.right, tables.joined].map((source) => [source.revision, rowsOf(source)]),
  ]
  const committed = state()
  for (const refuse of [
    () => tables.commit(edit, initial),
    () => tables.commit({ ...edit, left: [{ insert: left[0] }] }),
    () => tables.commit({ left: [{ remove: 'b' }], right: [{ insert: right[0] }] }),
    () => tables.commit({ ...edit, left: [{ id: 'a', patch: { hull: 'ghost' } }] }),
    () => tables.commit({ left: [{ remove: 'a' }], right: [{ remove: 'skiff' }] }),
    () => tables.commit({ left: [{ remove: 'a' }], right: [{ id: 'skiff', patch: { hp: 'bad' } }] }),
    () =>
      tables.commit({
        left: [{ id: 'a', patch: { lane: 3 } }],
        right: [{ id: 'skiff', patch: { hp: 1 } }],
      }),
  ]) {
    assert.throws(refuse)
    assert.deepEqual(state(), committed)
    assert.equal(heard.length, 0)
  }
  tables.commit({ right: [{ id: 'skiff', patch: { hp: 20 } }] }, revision)
  verify()
  assert.deepEqual(session.read(), [
    { lane: 'south', n: 2, hp: 40 },
    { lane: 'north', n: 1, hp: 70 },
  ])
  tables.dispose()
})

test('throwing observers see installed inputs and cannot reenter or suppress notifications', () => {
  const { tables, session, verify } = harbor()
  const initial = tables.revision
  const events: string[] = []
  const stop = tables.left.subscribe(() => {
    assert.equal(tables.revision, initial + 1)
    assert.equal(tables.right.get('skiff')?.hp, 15)
    assert.equal(tables.joined.get('a')?.lane, 'south')
    assert.deepEqual(session.read(), [
      { lane: 'south', n: 2, hp: 30 },
      { lane: 'north', n: 1, hp: 70 },
    ])
    assert.throws(() => tables.commit({ left: [{ remove: 'c' }] }))
    for (const owner of [tables, tables.left, tables.right, tables.joined])
      assert.throws(() => owner.dispose(), /Reentrant linked disposal/)
    events.push('left')
    throw Error('HUD closed')
  })
  tables.right.subscribe(() => events.push('right'))
  tables.joined.subscribe(() => events.push('joined'))
  session.subscribe(() => events.push('result'))
  assert.throws(
    () =>
      tables.commit({
        left: [{ id: 'a', patch: { lane: 'south' } }],
        right: [{ id: 'skiff', patch: { hp: 15 } }],
      }),
    /HUD closed/,
  )
  verify()
  assert.deepEqual(events.sort(), ['joined', 'left', 'result', 'right'])
  stop()
  tables.commit({ left: [{ remove: 'c' }] })
  verify()
  tables.dispose()
  tables.dispose()
  assert.equal(problem(session.refresh()).code, 'operation.closed')
  assert.throws(() => tables.commit({ right: [{ remove: 'whale' }] }))
  for (const source of [tables.left, tables.right, tables.joined]) assert.throws(() => source.get('a'))
})

test('replacing a row with the same key moves its rank and updates the reverse index', () => {
  const { tables, session, verify } = harbor()
  const heard: unknown[] = []
  session.subscribe((now) => heard.push(now))
  const initial = tables.revision
  assert.equal(tables.commit({ right: [{ id: 'skiff', patch: { hp: 10 } }] }), initial)
  assert.equal(heard.length, 0)
  tables.commit({
    left: [{ remove: 'a' }, { insert: { ...left[0], hull: 'whale' } }],
  })
  verify()
  assert.deepEqual(session.read(), [
    { lane: 'south', n: 1, hp: 10 },
    { lane: 'north', n: 2, hp: 140 },
  ])
  tables.commit({ right: [{ id: 'whale', patch: { hp: 11 } }] })
  verify()
  assert.deepEqual(session.read(), [
    { lane: 'south', n: 1, hp: 10 },
    { lane: 'north', n: 2, hp: 22 },
  ])
  assert.equal(heard.length, 2)
  tables.dispose()
})

test('seed 73: each joint revision agrees with the full join and delivers at most one update', () => {
  const { tables, session, verify } = harbor()
  const rand = mulberry(73)
  let calls = 0
  session.subscribe(() => calls++)
  for (let i = 0; i < 150; i++) {
    const before = session.read()
    calls = 0
    const ship = left[Math.floor(rand() * left.length)]
    const hull = right[Math.floor(rand() * right.length)]
    const lane = rand() < 0.5 ? 'north' : 'south'
    tables.commit({
      left: [{ id: ship.id, patch: { lane, hull: hull.id } }],
      right: [{ id: hull.id, patch: { hp: Math.floor(rand() * 5) } }],
    })
    verify()
    assert.equal(
      calls,
      JSON.stringify(before) === JSON.stringify(session.read()) ? 0 : 1,
      'revision ' + i,
    )
  }
  tables.left.dispose()
  assert.equal(problem(session.refresh()).code, 'operation.closed')
  assert.throws(() => tables.commit({}))
})
