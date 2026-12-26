import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, type Output } from '../packages/engine/src/composition'
import { compileNetwork, replica } from '../packages/engine/src/network'
import { hosting } from '../packages/engine/src/public'
import { arena, duel, submit } from './world-hosting/duel'
import { take } from './world-hosting/h2-fixed'

// Round the rational 120 Hz offset from the original epoch, with no imported clock.
const at = (step: number) => Number((BigInt(step) * 1_000_000n + 60n) / 120n)
const damage = 6,
  cost = 3,
  cooldown = 250000
const fields = [ref('Ada', 'energy'), ref('Bo', 'health'), ref('Ada', 'readyAt')]
const state = (hits: number) => [7 - cost * hits, Math.max(0, 10 - damage * hits), cooldown * hits]
const event = ({ time, name, value }: Output) => [Math.round(time * 1e6), name, value]
const shots = [
  { received: 0, step: 1, verdict: 'applied', hits: 1 },
  { received: 249999, step: 30, verdict: 'ability.cooldown', hits: 1 },
  { received: 250000, step: 31, verdict: 'applied', hits: 2 },
]
const entry = { type: 'match', roomId: 'Range', seed: 71 }
const health = [8, 10]
const expected = [
  [0, 'contact', 4],
  [250000, 'ready', 250000],
  [250000, 'contact', 0],
]

test('H2-B · direct and v1 read the start of the step and spend only on the two successful hits', () => {
  const plan = compileNetwork(duel(false, health))
  const local: Output[] = [],
    remote: Output[] = []
  const sim = plan.game.create({ seed: entry.seed, onEmit: (o) => local.push(o) })
  const host = plan.server(entry.roomId, { seed: entry.seed, onEmit: (o) => remote.push(o) })
  try {
    const client = replica('Ada')
    take(client.accept(take(host.join('Ada'))))
    for (const [i, { step, verdict, hits }] of shots.entries()) {
      const us = at(step - 1)
      sim.advanceToTick(us)
      take(host.advanceToTick(us))
      const direct = sim.trySend('arrowAda', 1, 'Bo')
      const request = take(client.act('fireAda'))
      const result = take(host.exchange('Ada', request))
      assert.ok(result.kind === 'receipt')
      assert.deepEqual([result.tick, result.sequence], [us, i + 1])
      assert.deepEqual(take(host.exchange('Ada', request)), result)
      for (const r of [direct, result.result]) assert.equal(r.ok ? 'applied' : r.error.code, verdict)
      assert.deepEqual(
        fields.map((f) => sim.read(f)),
        state(hits),
      )
      assert.deepEqual(
        fields.map((f) => host.read(f)),
        state(hits),
      )
    }
    assert.deepEqual(local.map(event), expected)
    assert.deepEqual(remote.map(event), expected)
  } finally {
    sim.dispose()
    host.dispose()
  }
})

test('H2-B/C · the paid but unexecuted deadline refuses a new press and keeps both original verdicts', () => {
  const origin = 9_999_937
  let now = origin
  const events: Output[] = []
  const group = take(
    arena('virtual', false, health).openGroup([entry], {
      nowUs: () => now,
      onOutput: ({ output }) => events.push(output),
    }),
  )
  try {
    const room = take(group.room(entry.roomId))
    const ada = take(room.commands.join('left', 'Ada'))
    const bo = take(room.commands.join('right', 'Bo'))
    const observer = take(room.watch('camera', 'Viewer'))
    const view = hosting.spectatorView(observer)
    function inspect(step: number, hits: number) {
      const f = take(observer.poll(view.after))
      assert.deepEqual([f.point.steps, f.point.positionUs, f.packet.tick], [step, at(step), at(step)])
      take(view.accept(f))
      assert.deepEqual(
        fields.map((k) => view.read(k)),
        state(hits),
      )
    }
    const requests = shots.map(({ step, received }, i) => {
      now = origin + received
      const request = submit(ada, i + 1, 'fireAda')
      const accepted = take(ada.exchange(request))
      assert.ok(accepted.kind === 'accepted' && accepted.step === step)
      const held = i === 1 ? take(room.control.receive(bo, submit(bo, 1, 'fireBo'))) : undefined
      return { request, held, accepted }
    })
    const sample = { source: 'virtual' as const, seq: 1, atUs: now }
    const first = take(group.sample(sample, { maxSteps: 29 }))
    assert.deepEqual(first.failures, [])
    assert.deepEqual([first.rooms[0].elapsedUs, first.rooms[0].positionUs], [250000, 241667])
    inspect(29, 1)
    const late = requests[1].held!
    const before = take(room.control.record())
    const denied = late()
    assert.ok(!denied.ok && denied.error.code === 'hosting.lateInput')
    assert.equal(take(room.commands.inspect(bo.scope.participantId)).acceptedThrough, 0)
    assert.deepEqual(take(ada.exchange(requests[1].request)), requests[1].accepted)
    assert.deepEqual(take(group.sample(sample)), first)
    assert.deepEqual(take(room.control.record()), before)
    assert.deepEqual(events.map(event), expected.slice(0, 1))
    take(group.drain())
    inspect(30, 1)
    assert.deepEqual(events.map(event), expected.slice(0, 2))
    now = origin + at(31)
    take(group.sample({ ...sample, seq: 2, atUs: now }))
    inspect(31, 2)
    const closed = take(room.control.record())
    const admissions = closed.steps.flatMap((s) => s.admissions).filter((e) => e.kind === 'submit')
    for (const [i, { step, received, verdict }] of shots.entries()) {
      const { request } = requests[i]
      const accepted = admissions[i]
      assert.deepEqual([accepted.step, accepted.receivedUs, accepted.request], [step, received, request])
      const r = take(ada.exchange(request))
      assert.ok(r.kind === 'final' && r.status !== 'cancelled')
      assert.deepEqual(
        [r.scope, r.sequence, r.step, r.inputUs, r.point.steps, r.point.positionUs],
        [ada.scope, i + 1, step, at(step - 1), step, at(step)],
      )
      assert.equal(r.status === 'applied' ? r.status : r.code, verdict)
    }
    assert.equal(late().ok, false)
    assert.deepEqual(take(room.control.record()), closed)
    assert.deepEqual(events.map(event), expected)
  } finally {
    take(group.close())
  }
})
