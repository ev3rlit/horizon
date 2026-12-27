import assert from 'node:assert/strict'
import { ref, type Output } from '../../packages/engine/src/composition'
import { compileNetwork } from '../../packages/engine/src/network'
import type { hosting } from '../../packages/engine/src/public'
import { arena, duel, submit } from './duel'
import { take } from './h2-fixed'
import { boundary, calls } from './h2-partition'

const entry = { type: 'match', roomId: 'Match', seed: 71 }
const health = [8, 10]
const event = ({ time, name, value }: Output) => [Math.round(time * 1e6), name, value]
const first = [2, 4, 250000, 4, 4, 250000]
const last = [2, 1, 500000, 0, 4, 250000]

function direct() {
  const events: ReturnType<typeof event>[] = []
  const sim = compileNetwork(duel(false, health)).game.create({
    seed: 71,
    onEmit: (o) => events.push(event(o)),
  })
  const read = () =>
    ['Ada', 'Bo'].flatMap((id) => ['health', 'energy', 'readyAt'].map((k) => sim.read(ref(id, k))))
  try {
    take(sim.trySend('duelHit', { arrowAda: 1, arrowBo: 2 }, 'duelHit'))
    assert.deepEqual(read(), first)
    for (const us of [241667, 249999]) {
      sim.advanceToTick(us)
      const early = sim.trySend('arrowAda', 1, 'Bo')
      assert.ok(!early.ok && early.error.code === 'ability.cooldown')
      assert.deepEqual(read(), first)
    }
    sim.advanceToTick(250000)
    take(sim.trySend('arrowAda', 1, 'Bo'))
    sim.advanceToTick(258333)
    assert.deepEqual(read(), last)
    return events
  } finally {
    sim.dispose()
  }
}

// A serial resolver can pass a symmetric nonlethal example. Use a lethal
// pair as well so the second action demonstrates the order dependence.
function serial(actor: string, target: string) {
  const sim = compileNetwork(duel()).game.create({ seed: 71 })
  try {
    take(sim.trySend('arrow' + actor, 1, target))
    const reply = sim.trySend('arrow' + target, 1, actor)
    assert.ok(!reply.ok && reply.error.code === 'actor.depleted')
    return ['Ada', 'Bo'].map((id) => sim.read(ref(id, 'health')))
  } finally {
    sim.dispose()
  }
}

function combat(
  plan: hosting.HostingPlan,
  mode: 'once' | 'ten' | 'oneStep',
  reverse = false,
  pauseAt?: number,
) {
  let now = 0
  const events: ReturnType<typeof event>[] = []
  const group = take(
    plan.openGroup([entry], { nowUs: () => now, onOutput: (m) => events.push(event(m.output)) }),
  )
  try {
    const room = take(group.room(entry.roomId))
    const ada = take(room.commands.join('left', 'Ada'))
    const bo = take(room.commands.join('right', 'Bo'))
    const left = submit(ada, 1, 'fireAda'),
      right = submit(bo, 1, 'fireBo')
    const orders = [
      [ada, left],
      [bo, right],
    ] as const
    for (const [player, input] of reverse ? orders.toReversed() : orders) {
      const receipt = take(player.exchange(input))
      assert.ok(receipt.kind === 'accepted' && receipt.step === 1)
    }
    const delayed = take(room.control.receive(bo, submit(bo, 2, 'fireBo')))
    const early = submit(ada, 2, 'fireAda'),
      ready = submit(ada, 3, 'fireAda')
    let seq = 0,
      pausedUs = 0,
      sent = false
    const funding = (atUs: number, cap?: number, pause?: string[], resume?: string[]) => {
      now = atUs
      const report = take(
        group.sample(
          {
            source: 'virtual',
            atUs,
            seq: ++seq,
            ...(pause && { pause }),
            ...(resume && { resume }),
          },
          cap === undefined ? {} : { maxSteps: cap },
        ),
      )
      assert.deepEqual(report.failures, [])
      return report.rooms[0]
    }
    for (const { through, cap } of calls(mode, 31)) {
      if (through === undefined) {
        assert.deepEqual(take(group.drain({ maxSteps: cap })).failures, [])
        continue
      }
      if (!sent && through >= 250000) {
        for (const [input, us, step] of [
          [early, 249999, 30],
          [ready, 250000, 31],
        ] as const) {
          now = us + pausedUs
          const accepted = take(ada.exchange(input))
          assert.ok(accepted.kind === 'accepted' && accepted.step === step)
        }
        sent = true
      }
      const point = funding(through + pausedUs, cap, through === pauseAt ? [entry.roomId] : undefined)
      if (through === pauseAt) {
        const blocked = ada.exchange(early)
        assert.ok(!blocked.ok && blocked.error.code === 'hosting.paused')
        pausedUs += 50000
        const resumed = funding(through + pausedUs, cap, undefined, [entry.roomId])
        assert.equal(resumed.elapsedUs, through)
        assert.equal(resumed.steps, point.steps)
      }
    }
    assert.equal(pausedUs, pauseAt ? 50000 : 0)
    const stale = delayed()
    assert.ok(!stale.ok && stale.error.code === 'hosting.lateInput')
    const before = take(room.control.record())
    const final = [...orders, [ada, early] as const, [ada, ready] as const].map(([player, input]) => {
      const r = take(player.exchange(input))
      assert.ok(r.kind === 'final' && r.status !== 'cancelled')
      assert.deepEqual(r.scope, player.scope)
      assert.equal(r.sequence, input.sequence)
      return [r.step, r.inputUs, r.status === 'applied' ? 'hit' : r.code]
    })
    assert.deepEqual(final, [
      [1, 0, 'hit'],
      [1, 0, 'hit'],
      [30, 241667, 'ability.cooldown'],
      [31, 250000, 'hit'],
    ])
    assert.deepEqual(take(room.control.record()), before)
    assert.equal(before.steps.length, 31)
    for (const [i, row] of before.steps.entries()) {
      assert.deepEqual(
        [row.inputUs, row.positionUs, row.values],
        [boundary(i), boundary(i + 1), [0, ...(i === 30 ? last : first)]],
        'step ' + (i + 1),
      )
    }
    assert.deepEqual(
      before.steps.flatMap((row) => row.outputs.map(event)),
      events,
    )
    return {
      tape: before,
      events,
      final,
      wallUs: now,
      arrival: before.steps[0].finals.map((f) => f.seat),
    }
  } finally {
    take(group.close())
  }
}

export function attackPartitions() {
  const sequential = [serial('Ada', 'Bo'), serial('Bo', 'Ada')]
  assert.deepEqual(sequential, [
    [4, 0],
    [0, 4],
  ])
  const expected = direct()
  const plan = arena('virtual', false, health)
  const runs = {
    once: combat(plan, 'once'),
    ten: combat(plan, 'ten'),
    oneStep: combat(plan, 'oneStep'),
    reversed: combat(plan, 'ten', true),
    pauseEarly: combat(plan, 'ten', false, 20000),
    pauseLate: combat(plan, 'ten', false, 240000),
  }
  const manual = arena('manual', false, health)
  const decisions = (tape: hosting.InputRecord) =>
    tape.steps.map(({ applied, outputs }) => ({ applied, outputs }))
  for (const [mode, r] of Object.entries(runs)) {
    assert.deepEqual(r.events, expected, mode)
    assert.deepEqual(decisions(r.tape), decisions(runs.once.tape), mode)
    const group = take(manual.openGroup([entry]))
    try {
      const tape = take(take(group.room(entry.roomId)).control.replay(r.tape))
      assert.deepEqual(decisions(tape), decisions(r.tape))
    } finally {
      take(group.close())
    }
  }
  assert.deepEqual(runs.ten.arrival, ['left', 'right'])
  assert.deepEqual(runs.reversed.arrival, ['right', 'left'])
  return {
    sequential,
    events: expected,
    final: runs.once.final,
    runs: Object.fromEntries(
      Object.entries(runs).map(([k, { arrival, wallUs }]) => [k, { arrival, wallUs }]),
    ),
  }
}

if (import.meta.main) console.log(JSON.stringify(attackPartitions()))
