import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  abilitySet,
  attributeSet,
  contribution,
  deriveAbility,
  gameplay,
  impact,
  inspectAbility,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'

const body = attributeSet('Body', { id: 'Health', base: 20 }, { id: 'Armor', base: 3 })
const crack = s.effect('Crack', s.change('Armor', -3), s.duration(s.seconds(2)))
const sunder = s.compose(s.impact, 'Sunder', s.append(s.apply(s.target(), crack)))

test('a catalog has the original sampled plan, including an explicit late slot and compiled edit address', () => {
  const prior = deriveAbility(impact, { kind: 'Ability', id: 'Impact' }, 'Sunder', {
    op: 'add',
    path: ['implementation', 'parameters', 'steps', 1],
    value: { op: 'apply', to: 'target', effect: 'Crack' },
  })
  const before = {
    ...prior,
    definitions: [...prior.definitions, body, contribution('Crack', 'Armor', -3, { duration: 2 })],
  }
  const after = s.catalog(s.impact, sunder, body, crack, crack)
  assert.deepEqual(after, before)
  assert.ok(Object.isFrozen(after.definitions))
  assert.deepEqual(s.inspect(sunder).recipe.origin?.paths, [['steps', 1]])
  assert.deepEqual(s.install(after, sunder).origins, before.origins)
  const host = {
    actors: [
      { id: 'Bolt', attributes: [], grants: ['Sunder'] },
      { id: 'Wall', attributes: ['Body'] },
    ],
  }
  const runtime = AbilityRuntime.processor()
  const compile = (data: typeof before) =>
    compileGame(gameplay({ ...data, ...host }), { processors: [runtime] })
  const run = compile(before).create()
  const owner = run.processor(runtime).actor('Bolt'),
    target = run.processor(runtime).actor('Wall')
  assert.equal(
    owner.tryActivate(owner.readGrants()[0], target, { setByCaller: { 'Impact.Change': -5 } }).status,
    'Succeeded',
  )
  run.advanceTo(1)
  const copy = compile(after).restore(JSON.parse(JSON.stringify(run.snapshot())))
  assert.deepEqual(copy.snapshot(), run.snapshot())
  assert.equal(copy.nextTick, null)
  for (const sim of [run, copy]) {
    const wall = sim.processor(runtime).actor('Wall')
    assert.deepEqual([wall.read('Health'), wall.read('Armor')], [15, 0])
    sim.advanceTo(2)
    assert.equal(wall.read('Armor'), 3)
    sim.dispose()
  }
})
test('set slots, forward references, generated effects, profiles and source paths remain independent', () => {
  const set = abilitySet('Kit', { effects: [{ definition: 'Crack' }] })
  const cast = s.ability('Launch', s.apply(s.self(), crack.id), s.cue('Aim'))
  const ring = s.compose(cast, 'Chime', s.append(s.repeat(2, s.cue('Clang'))))
  const paid = s.ability(
    'Toll',
    s.transaction(
      s.pay(s.cost('Armor', 1)),
      s.interrupt(s.onEvent('Stop')),
      s.onInterrupt(s.refund(s.currentPayment())),
      s.damage(s.self(), 1),
    ),
  )
  const deck = s.catalog(body, cast, ring, crack, set, paid)
  assert.deepEqual(
    deck.definitions.map((d) => (d as { id: string }).id),
    ['Body', 'Launch', 'Chime', 'Crack', 'Kit', 'Toll.Impact.1', 'Toll'],
  )
  assert.deepEqual(deck.profiles, ['gas.bonus-then-base'])
  const line = inspectAbility(deck, { kind: 'Ability', id: ring.id })
  assert.deepEqual(
    line.ancestors[0].paths,
    [2, 3].map((i) => ['implementation', 'parameters', 'steps', i]),
  )
  assert.deepEqual(ring.origin?.paths, [['steps', 2]])
  assert.deepEqual(s.library(cast, ring).origins[0].paths, ring.origin?.paths)
  assert.throws(() => s.catalog(crack, s.effect(crack.id, s.change('Armor', 4))))
  assert.throws(() => s.catalog(s.impact, s.impact))
  assert.throws(() =>
    s.install({ ...deck, origins: [{ ...line.ancestors[0], paths: [['wrong']] }] }, ring),
  )
})
