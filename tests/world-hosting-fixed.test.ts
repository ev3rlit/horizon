import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from '../packages/engine/src/composition'
import { hosting } from '../packages/engine/src/public'
import { combatant, strike } from '../packages/engine/src/gameplay'
import { domainResult, sphere, sweep, compileDomain } from '../packages/engine/src/domains'
import { network, replicate, serverOnly, grant } from '../packages/engine/src/network'
import { buy, shops, purchasePair, take } from './world-hosting/h2-fixed'

test('H2-A · the same two receipts give the same committed steps in reverse order, slices, budget and manual replay', () => {
  const original = purchasePair()
  const sliced = purchasePair(['South', 'North'], 10)
  const limited = purchasePair(['South', 'North'], 1, 2)
  const manual = shops('manual')
  try {
    const compare = (tape: hosting.InputRecord) => tape.steps.map(({ admissions: _, ...step }) => step)
    for (const tape of original) {
      const steps = compare(tape)
      assert.equal(steps.length, 13)
      assert.deepEqual(
        steps.slice(0, 12).map((s) => s.positionUs),
        Array.from({ length: 12 }, (_, i) => Math.round(((i + 1) * 1e6) / 120)),
      )
      assert.deepEqual(steps[11].values, [6, 12, 2])
      assert.deepEqual(steps[12].values, [5, 8, 3])
      assert.deepEqual(
        steps.flatMap((s) => s.outputs.map((o) => [s.inputUs, o.name, o.value])),
        [
          [0, 'supplied', 2],
          [100000, 'supplied', 1],
        ],
      )
      for (const other of [limited, sliced])
        assert.deepEqual(compare(other.find((t) => t.roomId === tape.roomId)!), steps)
      const room = take(manual.room(tape.roomId))
      const verified = take(room.control.replay(JSON.parse(JSON.stringify(tape))))
      assert.deepEqual(compare(verified), steps)
      assert.equal(room.control.replay(tape).ok, false)
    }
  } finally {
    take(manual.close())
  }
})

test('H2-A · the replay checks the first divergent boundary against live outputs', () => {
  const [tape] = purchasePair()
  const manual = shops('manual')
  try {
    const saved = structuredClone(tape)
    const modified = saved.steps.map((row, i) => (i === 4 ? { ...row, values: [0] } : row))
    const result = take(manual.room('North')).control.replay({ ...saved, steps: modified })
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'hosting.divergence')
    assert.deepEqual(result.error.path, ['steps', 4, 'values'])
  } finally {
    take(manual.close())
  }
})

test('H2-A · delayed ingress cannot fill paid debt, but preassigned orders and old replies survive pause', () => {
  let now = 0
  const group = shops('realtime', { nowUs: () => now })
  try {
    const room = take(group.room('North'))
    const player = take(room.commands.join('customer', 'Ada'))
    const a = buy(player, 1, 2),
      b = buy(player, 2, 1)
    const late = take(room.control.receive(player, b))
    take(player.exchange(a))
    now = 8333
    const second = take(room.control.receive(player, b))
    const one = take(group.sample({ seq: 1, atUs: 8333, source: 'realtime' }))
    assert.equal(one.rooms[0].steps, 1)
    const rejected = late()
    assert.ok(!rejected.ok && rejected.error.code === 'hosting.lateInput')
    const accepted = take(second())
    assert.ok(accepted.kind === 'accepted' && accepted.step === 2)
    now = 100000
    const stop = { seq: 2, atUs: now, source: 'realtime' as const, pause: ['North'] }
    const partial = take(group.sample(stop, { maxSteps: 0 }))
    assert.deepEqual(take(group.sample(stop)), partial)
    const duplicate = take(player.exchange(a))
    assert.ok(duplicate.kind === 'final' && duplicate.status === 'applied' && duplicate.inputUs === 0)
    assert.deepEqual(take(take(room.control.receive(player, a))()), duplicate)
    assert.equal(take(player.exchange(b)).kind, 'accepted')
    const fresh = player.exchange(buy(player, 3, 1))
    assert.ok(!fresh.ok && fresh.error.code === 'hosting.paused')
    now = 200000
    take(group.sample({ seq: 3, atUs: now, source: 'realtime', resume: ['North'] }))
    const report = take(group.drain())
    assert.deepEqual(
      report.rooms.map((r) => r.steps),
      [12, 24],
    )
    const final = take(player.exchange(b))
    assert.ok(final.kind === 'final' && final.status === 'applied' && final.inputUs === 8333)
    assert.equal(take(room.control.record()).steps.flatMap((s) => s.outputs).length, 2)
  } finally {
    take(group.close())
  }
})

test('H2-B · a real domain sweep at 249999 and 250000 us uses steps 30 and 31; retry does no damage', () => {
  const plan = take(
    domainResult(
      combatant({ id: 'Ranger', health: 4, energy: 7 }),
      combatant({ id: 'Tower', health: 10 }),
      strike({ id: 'arrow', actor: 'Ranger', cost: 3, damage: 6, cooldown: '250ms' }),
      sphere('Tower', [0, 0, 4], 1),
      sweep('fire', 'arrow', { from: [0, 0, 0], to: [0, 0, 10] }),
    ),
  )
  const fields = [ref('Ranger', 'energy'), ref('Tower', 'health'), ref('Ranger', 'readyAt')]
  const policy = network(
    plan,
    grant('Ada', 'fire', 'ability.cooldown'),
    ...fields.map((field) => replicate(field, serverOnly())),
  )
  const source = 'virtual'
  const rooms = hosting.roomFragment('battle', {
    version: 1,
    rooms: [
      {
        id: 'range',
        owner: 'worldRuntime',
        world: 'Battle',
        recovery: 'volatile',
        driver: { source, kind: source },
        publish: { replication: 'policy', after: 'step' },
        commands: { version: 2, boundary: 'beforeStep', history: 8 },
        timing: { seats: ['left'] },
      },
    ],
  })
  const linked = take(
    hosting.compileHosting(
      rooms,
      { version: 1, definitions: [{ id: 'Battle', game: policy.game, clock: { source, hz: 120 } }] },
      { policy },
    ),
  )
  let now = 0
  const group = take(
    linked.openGroup([{ type: 'range', roomId: 'range', seed: 71 }], { nowUs: () => now }),
  )
  const direct = compileDomain(plan).create()
  try {
    const room = take(group.room('range')),
      client = take(room.commands.join('left', 'Ada'))
    const shoot = (sequence: number): hosting.CommandRequest => ({
      version: 2,
      kind: 'submit',
      id: 'fire',
      sequence,
      epoch: client.epoch,
      scope: client.scope,
    })
    const requests = [shoot(1), shoot(2), shoot(3)]
    for (const [i, us] of [0, 249999, 250000].entries()) {
      now = us
      const receipt = take(client.exchange(requests[i]))
      assert.ok(receipt.kind === 'accepted' && receipt.step === [1, 30, 31][i])
    }
    now = 258333
    assert.deepEqual(take(group.sample({ source, seq: 1, atUs: now })).failures, [])
    const frames = take(room.control.record()).steps
    assert.deepEqual(frames[29].values, [4, 4, 250000])
    assert.deepEqual(frames[30].values, [1, 0, 500000])
    const second = take(client.exchange(requests[1]))
    assert.ok(
      second.kind === 'final' &&
        second.status === 'rejected' &&
        second.code === 'ability.cooldown' &&
        second.inputUs === 241667,
    )
    const third = take(client.exchange(requests[2]))
    assert.ok(third.kind === 'final' && third.status === 'applied' && third.inputUs === 250000)
    assert.deepEqual(
      frames.flatMap((f) =>
        f.outputs.filter((o) => o.name === 'contact').map((o) => [f.steps, o.value]),
      ),
      [
        [1, 4],
        [31, 0],
      ],
    )
    take(direct.act('fire'))
    direct.run.advanceToTick(249999)
    const early = direct.act('fire')
    assert.ok(!early.ok && early.error.code === 'ability.cooldown')
    direct.run.advanceToTick(250000)
    take(direct.act('fire'))
    assert.deepEqual(
      fields.map((field) => direct.run.read(field)),
      frames[30].values,
    )
  } finally {
    direct.run.dispose()
    take(group.close())
  }
})

test('H2-A · manual replay refuses pending work and validates all acquisition boundaries before starting', () => {
  const live = shops('virtual')
  const manual = shops('manual', {}, ['Replay'])
  try {
    const source = take(live.room('North'))
    const ada = take(source.commands.join('customer', 'Ada'))
    take(ada.exchange(buy(ada, 1, 2)))
    const target = take(manual.room('Replay'))
    const pending = target.control.replay(take(source.control.record()))
    assert.ok(!pending.ok && pending.error.code === 'hosting.unsupported')
    take(live.sample({ source: 'virtual', seq: 1, atUs: 8333 }))
    const tape = take(source.control.record())
    for (const change of [{ order: 30 }, { receivedUs: 8333 }, { step: 2 }]) {
      const corrupted = {
        ...tape,
        steps: tape.steps.map((s) => ({
          ...s,
          admissions: s.admissions.map((a) => (a.kind === 'submit' ? { ...a, ...change } : a)),
        })),
      }
      const bad = target.control.replay(corrupted)
      assert.ok(!bad.ok)
      assert.equal(take(target.control.record()).steps.length, 0)
    }
    assert.equal(take(target.control.replay(tape)).steps.length, 1)
  } finally {
    take(live.close())
    take(manual.close())
  }
})
