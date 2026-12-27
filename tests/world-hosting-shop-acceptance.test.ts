import assert from 'node:assert/strict'
import test from 'node:test'
import { compileDomain } from '../packages/engine/src/domains'
import { compileNetwork, replica } from '../packages/engine/src/network'
import { hosting } from '../packages/engine/src/public'
import { compileWorlds } from '../packages/engine/src/worlds'
import { cash, counter, items, stock, trading } from './network-counter'
import { buy, shopDefinition, shops, take } from './world-hosting/h2-fixed'

// Independent reference: round the rational period from the origin, never sum rounded frames.
const at = (step: number) => Number((BigInt(step) * 1_000_000n + 60n) / 120n)
const fields = [stock, cash, items]
const hand = (sold: number) => [8 - sold, 20 - 4 * sold, sold]
const stores = [
  { id: 'North', quantities: [2, 1], states: [hand(2), hand(3)] },
  { id: 'South', quantities: [3, 3], states: [hand(3), hand(3)] },
]
const expected = (id: string, i: number) =>
  id === 'South' && i === 1 ? 'supply.insufficient' : 'applied'
const ids = stores.map((s) => s.id)

test('H2-A · direct and v1 checks for purchases just before and at 100 ms', () => {
  for (const { id, quantities, states } of stores) {
    const direct = compileDomain(trading).create({ seed: 71 })
    const server = compileNetwork(counter()).server(id, { seed: 71 })
    try {
      const client = replica('Ada')
      take(client.accept(take(server.join('Ada'))))
      for (const [i, quantity] of quantities.entries()) {
        const us = at(11 + i)
        direct.run.advanceToTick(us)
        take(server.advanceToTick(us))
        const result = direct.act('buy', quantity)
        const response = take(server.exchange('Ada', take(client.act('buy', quantity))))
        assert.ok(response.kind === 'receipt')
        assert.deepEqual([response.sequence, response.tick], [i + 1, us])
        for (const r of [result, response.result])
          assert.equal(r.ok ? 'applied' : r.error.code, expected(id, i))
        assert.deepEqual(
          fields.map((f) => direct.run.read(f)),
          states[i],
        )
        assert.deepEqual(
          fields.map((f) => server.read(f)),
          states[i],
        )
      }
    } finally {
      direct.run.dispose()
      server.dispose()
    }
  }
})

test('H2-A · paying once per member doubles time on the shared runtime', () => {
  const live = compileWorlds(shopDefinition('virtual').project).create()
  try {
    const handles = ids.map((id) => live.instantiate('Shop', id, 71))
    for (const h of handles) live.start(h)
    for (const n of [12, 24]) {
      assert.deepEqual(live.advance(0.1), [])
      for (const h of handles) {
        const { steps, elapsed, lag } = live.inspect(h)
        assert.deepEqual([steps, elapsed, lag], [n, at(n), 0])
      }
    }
  } finally {
    live.close()
  }
})

function run(order: string[], pollEarly: boolean) {
  const origin = 7_000_000
  let now = origin
  const events: unknown[] = []
  const group = shops(
    'virtual',
    {
      nowUs: () => now,
      onOutput: ({ world, output }) => events.push([world.id, output.time, output.name, output.value]),
    },
    order,
  )
  try {
    const members = stores.map(({ id, quantities, states }) => {
      const room = take(group.room(id))
      const client = take(room.commands.join('customer', 'Ada'))
      const viewer = take(room.watch('customer', 'Ada'))
      const view = hosting.spectatorView(viewer)
      const requests = quantities.map((q, i) => buy(client, i + 1, q))
      return { id, room, client, viewer, view, requests, states }
    })
    for (const [i, us] of [99999, 100000].entries()) {
      now = origin + us
      for (const { client, requests } of members) {
        const r = take(client.exchange(requests[i]))
        assert.ok(r.kind === 'accepted' && r.step === 12 + i)
      }
    }
    const traces = [12, 13].map((step, i) => {
      now = origin + at(step)
      const sample = { source: 'virtual' as const, seq: i + 1, atUs: now }
      const report = take(group.sample(sample))
      assert.deepEqual(report.failures, [])
      assert.deepEqual(report.rooms.map((r) => r.roomId).sort(), ids)
      assert.deepEqual(take(group.sample(sample)), report)
      for (const r of report.rooms)
        assert.deepEqual([r.steps, r.positionUs, r.elapsedUs], [step, at(step), at(step)])
      return members.map(({ id, room, client, viewer, view, requests, states }) => {
        const progress = take(room.commands.inspect(client.scope.participantId))
        assert.deepEqual([progress.acceptedThrough, progress.finalizedThrough], [2, i + 1])
        const reply = take(client.exchange(requests[i]))
        assert.ok(reply.kind === 'final' && reply.status !== 'cancelled')
        assert.deepEqual(reply.scope, client.scope)
        assert.deepEqual(
          [reply.sequence, reply.step, reply.inputUs, reply.point],
          [i + 1, step, at(step - 1), { steps: step, positionUs: at(step) }],
        )
        assert.equal(reply.status === 'applied' ? 'applied' : reply.code, expected(id, i))
        if (i === 0) assert.equal(take(client.exchange(requests[1])).kind, 'accepted')
        if (pollEarly || i === 1) {
          const frame = take(viewer.poll(view.after))
          const { ownerTerm, generation } = client.scope
          assert.deepEqual(frame.point, { roomId: id, ownerTerm, generation, ...reply.point })
          assert.equal(frame.packet.tick, at(step))
          take(view.accept(frame))
          assert.deepEqual(
            fields.map((f) => view.read(f)),
            states[i],
          )
        }
        const tape = take(room.control.record())
        assert.equal(tape.steps.length, step)
        assert.deepEqual(tape.pending, [])
        assert.deepEqual(
          tape.steps[0].admissions.slice(1),
          requests.map((request, j) => ({
            kind: 'submit',
            request,
            receivedUs: 99999 + j,
            step: 12 + j,
            order: j + 1,
          })),
        )
        for (const [j, row] of tape.steps.entries()) {
          assert.deepEqual(
            [row.inputUs, row.positionUs, row.throughOrder],
            [at(j), at(j + 1), Math.max(0, j - 10)],
          )
          assert.deepEqual(row.values, j < 11 ? hand(0) : states[j - 11])
        }
        return tape
      })
    })
    assert.deepEqual(events, [
      ['North', at(11) / 1e6, 'supplied', 2],
      ['South', at(11) / 1e6, 'supplied', 3],
      ['North', at(12) / 1e6, 'supplied', 1],
    ])
    return traces
  } finally {
    take(group.close())
  }
}

test('H2-A · a closed step can still carry an accepted order for a future boundary', () => {
  for (const [order, poll] of [
    [ids, true],
    [ids.toReversed(), true],
    [ids, false],
  ] as const) {
    const [partial, complete] = run(order, poll)
    const manual = shops('manual')
    try {
      for (const [i, id] of ids.entries()) {
        const { control } = take(manual.room(id))
        // pending is empty in both records. One still includes an unconsumed step-13 reservation.
        const rejected = control.replay(partial[i])
        assert.ok(!rejected.ok && rejected.error.code === 'hosting.unsupported')
        assert.equal(take(control.record()).steps.length, 0)
        const replay = take(control.replay(complete[i]))
        assert.deepEqual(
          replay.steps.map((s) => s.finals),
          complete[i].steps.map((s) => s.finals),
        )
      }
    } finally {
      take(manual.close())
    }
  }
})
