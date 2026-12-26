import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileGame,
  gameResult,
  ref,
  type Result,
  type Simulation,
} from '../packages/engine/src/composition'
import { combatant, simultaneousStrikes } from '../packages/engine/src/gameplay'
import { linkSimultaneous } from '../packages/engine/src/gameplay/simultaneous'
import { compileNetwork } from '../packages/engine/src/network'
import { duel } from './world-hosting/duel'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function denied(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code)
  return result.error
}
const status = (sim: Simulation, actor: string) =>
  ['health', 'energy', 'readyAt'].map((name) => sim.read(ref(actor, name)))

const ada = { event: 'arrowAda', target: 'Bo' }
const bo = { event: 'arrowBo', target: 'Ada' }
const events = [ada.event, bo.event]

test('H2-C: both lethal shots commit from the same state, except for an individually blocked target', () => {
  for (const shielded of [false, true]) {
    const plan = compileNetwork(JSON.parse(JSON.stringify(duel(shielded)))).game
    const resolve = linkSimultaneous(plan, 'duelHit', events)
    assert.equal(resolve.target(ada.event), 'Bo')
    for (const hits of [
      [ada, bo],
      [bo, ada],
    ]) {
      const contacts: number[] = []
      const sim = plan.create({ seed: 71, onEmit: (o) => contacts.push(o.value) })
      try {
        const results = take(resolve(sim, 0, hits))
        assert.equal(results.length, 2)
        if (shielded) denied(results[hits.indexOf(ada)], 'target.shielded')
        else assert.equal(take(results[hits.indexOf(ada)])[0].value, 0)
        assert.equal(take(results[hits.indexOf(bo)])[0].value, 0)
        assert.deepEqual(contacts, shielded ? [0] : [0, 0])
        assert.deepEqual(status(sim, 'Ada'), shielded ? [0, 7, 0] : [0, 4, 250000])
        assert.deepEqual(status(sim, 'Bo'), [shielded ? 4 : 0, 4, 250000])
      } finally {
        sim.dispose()
      }
    }
  }
})

const ranger = { id: 'fire', actor: 'Ranger', target: 'Tower', cost: 3, damage: 6, cooldown: '250ms' }
const scout = { ...ranger, id: 'aim', actor: 'Scout', cost: 2, damage: 3 }
function range(target = 'Tower') {
  const ir = take(
    gameResult(
      combatant({ id: 'Ranger', health: 4, energy: 7 }),
      combatant({ id: 'Scout', health: 3, energy: 3 }),
      combatant({ id: 'Tower', health: 10 }),
      combatant({ id: 'Bridge', health: 9 }),
      simultaneousStrikes({ id: 'volley', strikes: [ranger, { ...scout, target }] }),
    ),
  )
  return compileGame(JSON.parse(JSON.stringify(ir)))
}
const shoot = { event: ranger.id, target: ranger.target }
const aim = { event: scout.id, target: scout.target }

test('H2-B: grouped and ordinary fire share the 30th and 31st step boundaries and cost', () => {
  const plan = range()
  const resolve = linkSimultaneous(plan, 'volley', ['fire', 'aim'])
  const run = (grouped: boolean) => {
    const outputs: [number, string, number][] = []
    const sim = plan.create({ seed: 71, onEmit: (o) => outputs.push([o.time, o.name, o.value]) })
    try {
      const fire = () =>
        grouped ? take(resolve(sim, sim.tick, [shoot]))[0] : sim.trySend('fire', 1, 'Tower')
      take(fire())
      for (const tick of [241667, 249999]) {
        sim.advanceToTick(tick)
        denied(fire(), 'ability.cooldown')
        assert.deepEqual(status(sim, 'Ranger'), [4, 4, 250000])
        assert.equal(sim.read(ref('Tower', 'health')), 4)
      }
      sim.advanceToTick(250000)
      take(fire())
      sim.advanceToTick(258333)
      assert.equal(sim.read(ref('Tower', 'health')), 0)
      assert.deepEqual(status(sim, 'Ranger'), [4, 1, 500000])
      return outputs
    } finally {
      sim.dispose()
    }
  }
  const direct = run(false)
  assert.deepEqual(direct, [
    [0, 'contact', 4],
    [0.25, 'ready', 250000],
    [0.25, 'contact', 0],
  ])
  assert.deepEqual(run(true), direct)
})

test('H2-C: aggregate shared damage before all contacts and publish in the supplied seat order', () => {
  for (const target of ['Tower', 'Bridge']) {
    const plan = range(target)
    const resolve = linkSimultaneous(plan, 'volley', ['fire', 'aim'])
    const contacts: number[] = []
    const sim = plan.create({ seed: 71, onEmit: (o) => contacts.push(o.value) })
    try {
      const result = take(resolve(sim, 0, [{ ...aim, target }, shoot]))
      const expected = target === 'Tower' ? [1, 1] : [6, 4]
      assert.deepEqual(contacts, expected)
      assert.deepEqual(
        result.map((outcome) => take(outcome)[0].value),
        expected,
      )
      assert.equal(sim.read(ref('Tower', 'health')), expected[1])
      assert.deepEqual(status(sim, 'Ranger'), [4, 4, 250000])
      assert.deepEqual(status(sim, 'Scout'), [3, 1, 250000])

      sim.advanceToTick(250000)
      const next = take(resolve(sim, sim.tick, [{ ...aim, target }, shoot]))
      denied(next[0], 'ability.resource')
      assert.equal(take(next[1])[0].value, 0)
      assert.deepEqual(status(sim, 'Scout'), [3, 1, 250000])
    } finally {
      sim.dispose()
    }
  }
})

test('H2-C: a full group uses rank only for output order and charges each actor exactly once', () => {
  const shots = Array.from({ length: 32 }, (_, i) => ({
    ...ranger,
    id: 'shot' + i,
    actor: 'Archer' + i,
    target: i % 2 ? 'Bridge' : 'Tower',
  }))
  const ir = take(
    gameResult(
      combatant({ id: 'Tower', health: 100 }),
      combatant({ id: 'Bridge', health: 98 }),
      shots.map(({ actor }) => combatant({ id: actor, health: 7, energy: 7 })),
      simultaneousStrikes({ id: 'volley', strikes: shots }),
    ),
  )
  const plan = compileGame(JSON.parse(JSON.stringify(ir)))
  const resolve = linkSimultaneous(
    plan,
    'volley',
    shots.map((s) => s.id),
  )
  const hits = shots.map((s) => ({ event: s.id, target: s.target }))
  for (const reverse of [false, true]) {
    const contacts: number[] = []
    const sim = plan.create({ onEmit: (o) => contacts.push(o.value) })
    try {
      const ordered = reverse ? [...hits].reverse() : hits
      const expected = ordered.map((hit) => (hit.target === 'Bridge' ? 2 : 4))
      const results = take(resolve(sim, 0, ordered))
      assert.deepEqual(contacts, expected)
      assert.deepEqual(
        results.map((r) => take(r)[0].value),
        expected,
      )
      for (const { actor } of shots) assert.deepEqual(status(sim, actor), [7, 4, 250000])
    } finally {
      sim.dispose()
    }
  }
})

test('H2-C: reject mismatched or duplicate proposals and fail the entire application on a stale clock', () => {
  const plan = range()
  const resolve = linkSimultaneous(plan, 'volley', ['fire', 'aim'])
  const sim = plan.create()
  try {
    take(resolve(sim, 0, [shoot]))
    const before = sim.snapshot()
    denied(resolve(sim, 0, [aim, aim]), 'ability.target')
    denied(resolve(sim, 0, [{ ...aim, target: 'Bridge' }]), 'ability.target')
    denied(resolve(sim, 250000, [aim, shoot]), 'ability.cooldown')
    assert.deepEqual(sim.snapshot(), before)
  } finally {
    sim.dispose()
  }
})

test('H2-C: a simultaneous group needs distinct actors, valid duration, and matching compiled strikes', () => {
  const duplicate = simultaneousStrikes({
    id: 'volley',
    strikes: [ranger, { ...scout, actor: 'Ranger' }],
  })
  assert.deepEqual(denied(duplicate, 'ability.conflict').path, ['strikes', 1, 'actor'])
  const invalid = simultaneousStrikes({ id: 'volley', strikes: [ranger, { ...scout, cooldown: '0ms' }] })
  assert.deepEqual(denied(invalid, 'ability.duration').path, ['strikes', 1, 'cooldown'])
  const plan = range()
  assert.throws(() => linkSimultaneous(plan, 'missing', ['fire', 'aim']))
  assert.throws(() => linkSimultaneous(plan, 'volley', ['fire']))
  const rebound = structuredClone(plan.ir)
  rebound.entities.find((e) => e.id === 'volley')!.relations![0].fields!.cost = 1
  const changed = compileGame(rebound)
  assert.throws(() => linkSimultaneous(changed, 'volley', ['fire', 'aim']))
})
