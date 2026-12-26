import assert from 'node:assert/strict'
import test from 'node:test'
import { hosting } from '../packages/engine/src/public'
import { buy, shopDefinition, take } from './world-hosting/h2-fixed'

function market(source: 'virtual' | 'manual') {
  const { fragment, project, sale } = shopDefinition(source)
  const rows = structuredClone(fragment[0])
  rows.rooms[0].timing!.seats = ['a', 'b']
  const grant = sale.grants![0]
  return take(
    hosting.compileHosting([rows], project, {
      sale: { ...sale, grants: [grant, { ...grant, peer: 'Bo' }] },
    }),
  )
}

const entry = { type: 'store', roomId: 'Market', seed: 71 }

function compete(tie: boolean, first: 'a' | 'b', delayed: boolean) {
  let now = 0
  const outputs: number[] = []
  const group = take(
    market('virtual').openGroup([entry], {
      nowUs: () => now,
      onOutput: ({ output }) => outputs.push(Number(output.value)),
    }),
  )
  try {
    const room = take(group.room(entry.roomId))
    const a = take(room.commands.join('a', 'Ada'))
    const b = take(room.commands.join('b', 'Bo'))
    const [early, late] = first === 'a' ? [a, b] : [b, a]
    // Either buyer can afford three, but six cost 24 against a balance of 20.
    now = 100
    const deliver = take(room.control.receive(early, buy(early, 1, 3)))
    if (!delayed) take(deliver())
    now = tie ? 100 : 200
    const next = buy(late, 1, 3)
    take(late.exchange(next))
    take(deliver())
    now = 8333
    const report = take(group.sample({ source: 'virtual', seq: 1, atUs: now }))
    assert.deepEqual(report.failures, [])
    const winner = take(deliver())
    const loser = take(late.exchange(next))
    assert.ok(
      winner.kind === 'final' && winner.status === 'applied',
      'the first received order must win',
    )
    assert.ok(
      loser.kind === 'final' && loser.status === 'rejected' && loser.code === 'supply.insufficient',
    )
    assert.deepEqual(outputs, [3])
    const tape = take(room.control.record())
    const row = tape.steps[0]
    assert.deepEqual(row.values, [5, 8, 3])
    assert.deepEqual(
      row.applied.map((r) => r.seat),
      first === 'a' ? ['a', 'b'] : ['b', 'a'],
    )
    assert.deepEqual(
      row.admissions.flatMap((r) => (r.kind === 'submit' ? [r.order] : [])),
      [1, 2],
    )
    assert.equal(row.throughOrder, 2)
    assert.deepEqual(
      row.admissions.flatMap((r) => (r.kind === 'submit' ? [r.receivedOrder ?? r.order] : [])),
      delayed ? [2, 1] : [1, 2],
    )
    return tape
  } finally {
    take(group.close())
  }
}

test('H2-A · delivery order cannot change the winner, even at the same microsecond or on replay', () => {
  for (const tie of [false, true])
    for (const first of ['a', 'b'] as const) {
      const original = compete(tie, first, false)
      const delayed = compete(tie, first, true)
      assert.deepEqual(delayed.steps[0].applied, original.steps[0].applied)
      const group = take(market('manual').openGroup([entry]))
      try {
        const { control } = take(group.room(entry.roomId))
        const conflict = structuredClone(delayed)
        for (const e of conflict.steps[0].admissions) if (e.kind === 'submit') e.receivedOrder = 1
        const failure = control.replay(conflict)
        assert.ok(!failure.ok && failure.error.code === 'hosting.divergence')
        assert.deepEqual(failure.error.path, ['steps', 0, 'receivedOrder'])
        const replay = take(control.replay(JSON.parse(JSON.stringify(delayed))))
        assert.deepEqual(replay.steps[0].finals, original.steps[0].finals)
      } finally {
        take(group.close())
      }
    }
})

test('H2-A · a held second request is eligible only after the first request of that participant', () => {
  const group = take(market('virtual').openGroup([entry]))
  try {
    const room = take(group.room(entry.roomId))
    const a = take(room.commands.join('a', 'Ada'))
    const b = take(room.commands.join('b', 'Bo'))
    const second = take(room.control.receive(a, buy(a, 2, 1)))
    take(b.exchange(buy(b, 1, 3)))
    take(a.exchange(buy(a, 1, 2)))
    take(second())
    assert.deepEqual(take(group.sample({ source: 'virtual', seq: 1, atUs: 8333 })).failures, [])
    const row = take(room.control.record()).steps[0]
    assert.deepEqual(
      row.applied.map((r) => [r.seat, r.sequence]),
      [
        ['b', 1],
        ['a', 1],
        ['a', 2],
      ],
    )
    assert.deepEqual(row.values, [3, 0, 5])
  } finally {
    take(group.close())
  }
})
