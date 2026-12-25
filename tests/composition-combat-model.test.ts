import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  errorDetails,
  gameResult,
  type Output,
  type GameInput,
  type Result,
} from '../packages/engine/src/composition'
import { combatant, strike } from '../packages/engine/src/gameplay'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

// The model uses integer arithmetic on three rows. It knows nothing about
// engine expressions, deadline heaps, rollback, input routing or effects.
const roster = [
  { id: 'Tor', health: 13, energy: 7 },
  { id: 'Ada', health: 11, energy: 6 },
  { id: 'Bo', health: 9, energy: 5 },
]
const attacks = roster.flatMap(({ id }, owner) => [
  { id: id + 'Bow', owner, cost: 3, damage: 4, ticks: 11 },
  { id: id + 'Spear', owner, cost: 2, damage: 2, ticks: 5 },
])
const scene = read(
  gameResult(
    roster.map((member) => combatant(member)),
    attacks.map(({ owner, ticks, ...spec }) =>
      strike({ ...spec, actor: roster[owner].id, cooldown: ticks + 'us' }),
    ),
  ),
)
const plan = compileGame(JSON.parse(JSON.stringify(scene)))

test('Three actors, shared deadlines, rest and shields agree with integer combat and replays after checkpoints', (t) => {
  let seed = 0x15bf7001
  const choose = (n: number) =>
    Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n)
  const counts = new Map<string, number>()
  const tally = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1)
  for (let round = 0; round < 48; round++) {
    const actors = roster.map((member) => ({ ...member, shield: 0, readyAt: 0 }))
    const outputs: Output[] = [],
      inputs: GameInput[] = [],
      errors: Array<{ code: string; details: Record<string, number> }> = []
    const observers = { onEmit: (o: Output) => outputs.push(o) }
    let run = plan.create(observers)
    let now = 0
    const due = () => actors.filter((a) => a.readyAt > now).sort((a, b) => a.readyAt - b.readyAt)
    const advance = (to: number) => {
      const from = outputs.length
      const ready = due().filter((a) => a.readyAt <= to)
      if (ready.length >= 2 && ready[0].readyAt === ready[1].readyAt) tally('tie')
      run.advanceToTick(Math.floor((now + to) / 2))
      run.advanceToTick(to)
      assert.deepEqual(
        outputs.slice(from).map((o) => [o.time, o.entity, o.name, o.value]),
        ready.map((a) => [a.readyAt / 1e6, a.id, 'ready', a.readyAt]),
      )
      now = to
    }
    for (let i = 0; i < 96; i++) {
      // Every round starts with two simultaneous uses in reverse id order.
      advance(now + (i < 2 ? 0 : i === 2 ? 11 : [0, 0, 1, 4, 5, 6, 10, 11, 12, 25][choose(10)]))
      const target = i < 2 ? 2 : choose(actors.length)
      const victim = actors[target]
      const move = i < 2 ? i * 2 : choose(9)
      const attack = attacks[move]
      const event = attack?.id ?? (move === 6 ? 'rest' : 'shield')
      const value = event === 'shield' ? { up: choose(2) } : 1
      inputs.push({ at: now / 1e6, event, value, entity: victim.id })
      let error: string | undefined
      let details: Record<string, number> = {}
      if (typeof value === 'object') victim.shield = value.up
      else if (event === 'rest') victim.energy = roster[target].energy
      else {
        const actor = actors[attack.owner]
        if (!actor.health) {
          error = 'actor.depleted'
          details = { health: actor.health }
        } else if (now < actor.readyAt) {
          error = 'ability.cooldown'
          details = { readyAt: actor.readyAt, remainingTicks: actor.readyAt - now }
        } else if (actor.energy < attack.cost) {
          error = 'ability.resource'
          details = { available: actor.energy, required: attack.cost }
        } else if (victim.shield) {
          error = 'target.shielded'
          details = { shield: victim.shield }
        } else if (!victim.health) {
          error = 'target.depleted'
          details = { health: victim.health }
        } else {
          actor.readyAt = now + attack.ticks
          actor.energy -= attack.cost
          victim.health = Math.max(0, victim.health - attack.damage)
        }
      }
      const before = outputs.length
      const result = run.trySend(event, value, victim.id)
      tally(error ?? (attack ? 'contact' : event))
      assert.equal(result.ok ? undefined : result.error.code, error, 'Round ' + round + ' step ' + i)
      if (!result.ok) {
        assert.equal(result.error.context.committed, false)
        assert.deepEqual(errorDetails(result.error), details)
        errors.push({ code: result.error.code, details })
      }
      assert.deepEqual(
        outputs.slice(before).map((o) => [o.time, o.entity, o.name, o.value]),
        !error && attack ? [[now / 1e6, victim.id, 'contact', victim.health]] : [],
      )
      const values = run.inspect().values
      for (const { id, ...state } of actors)
        for (const [key, n] of Object.entries(state))
          assert.equal(values[id + '.' + key], n, id + '.' + key + ' in round ' + round + ' step ' + i)
      assert.equal(run.nextTick, due()[0]?.readyAt ?? null)
      if (i % 19 === 1) {
        const saved = JSON.parse(JSON.stringify(run.snapshot()))
        run.dispose()
        run = plan.restore(saved, observers)
        tally('restore')
      }
    }
    advance(now + 12)
    const frames = [...read(plan.replay({ through: now / 1e6, inputs }))]
    assert.deepEqual(
      frames.flatMap((f) => f.outputs),
      outputs,
    )
    assert.deepEqual(
      frames.flatMap((f) => f.diagnostics.map((d) => ({ code: d.code, details: errorDetails(d) }))),
      errors,
    )
    assert.deepEqual(frames.at(-1)?.state.values, run.inspect().values)
    run.dispose()
  }
  for (const key of [
    'contact',
    'shield',
    'rest',
    'target.shielded',
    'ability.resource',
    'ability.cooldown',
    'actor.depleted',
    'target.depleted',
    'tie',
    'restore',
  ])
    assert.ok(counts.has(key), key)
  t.diagnostic(JSON.stringify(Object.fromEntries(counts)))
})
