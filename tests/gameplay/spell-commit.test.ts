import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'

const runtime = AbilityRuntime.processor()
const options = { processors: [runtime] }
const lock = s.effect('Breath', s.duration(s.seconds(4)), s.grantTag('Cooldown.Bell'))
const go = s.effect('Push', s.change('Flow', -2))
const price = s.pay(s.cost('Echo', 3))
const body = attributeSet('Sail', { id: 'Echo', base: 7, min: 0 }, { id: 'Flow', base: 1 })
const content = (bell: s.Ability, ...other: s.Recipe[]) =>
  gameplay(
    s.install(
      {
        definitions: [body],
        actors: [
          { id: 'North', attributes: ['Sail'], grants: [bell.id] },
          { id: 'South', attributes: ['Sail'] },
        ],
      },
      bell,
      ...other,
    ),
  )
const ring = s.ability('Ring', s.commit('Sound', price, { cooldown: lock }), s.apply(s.target(), go))

test('one named receipt pays and locks together, even after saving on the cooldown', () => {
  const source = s.readAbility(parse(stringify(ring)))
  const { definition, instructions } = s.inspect(source)
  assert.deepEqual(definition.data.costs, [{ attribute: 'Echo', amount: 3 }])
  assert.equal(definition.data.cooldown, lock.id)
  assert.deepEqual(
    instructions.map((i) => i.step),
    [
      { op: 'commit', key: 'Sound' },
      { op: 'apply', to: 'target', effect: go.id },
    ],
  )
  const plan = compileGame(content(source), options)
  const run = plan.create(),
    north = run.processor(runtime).actor('North'),
    south = run.processor(runtime).actor('South')
  const [bell] = north.readGrants()
  assert.equal(north.tryActivate(bell).status, 'Rejected')
  assert.equal(north.read('Echo'), 7)
  assert.equal(north.readTagCount('Cooldown.Bell'), 0)
  assert.equal(north.tryActivate(bell, south).status, 'Succeeded')
  assert.equal(south.read('Flow'), -1)
  run.advanceTo(2.5)
  const copy = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  for (const sim of [run, copy]) {
    const owner = sim.processor(runtime).actor('North'),
      target = sim.processor(runtime).actor('South')
    const cast = () => owner.tryActivate(owner.readGrants()[0], target).status
    assert.equal(cast(), 'Rejected')
    assert.equal(owner.read('Echo'), 4)
    assert.equal(owner.readTagCount('Cooldown.Bell'), 1)
    sim.advanceTo(4)
    assert.equal(cast(), 'Succeeded')
    assert.equal(owner.read('Echo'), 1)
    assert.equal(target.read('Flow'), -3)
    sim.advanceTo(8)
    assert.equal(cast(), 'Rejected')
    assert.equal(owner.readTagCount('Cooldown.Bell'), 0)
    assert.equal(owner.read('Echo'), 1)
    sim.dispose()
  }
  const broken = s.ability('Lost', s.commit('Sound', price, { cooldown: 'Missing' }))
  assert.equal(compileGameResult(content(broken), options).ok, false)
})

test('a delegated recipient defaults to the owner and obeys an explicit optional target', () => {
  const call = s.ability('Aid', s.apply(s.recipient(), go), s.change(s.recipient(), 'Flow', 1))
  const { definition, instructions } = s.inspect(call)
  assert.equal(definition.data.requiresTarget, false)
  assert.ok(instructions.every((i) => !Object.hasOwn(i.step, 'to')))
  const run = compileGame(content(call), options).create()
  const owner = run.processor(runtime).actor('North'),
    other = run.processor(runtime).actor('South')
  assert.equal(owner.tryActivate(owner.readGrants()[0]).status, 'Succeeded')
  assert.deepEqual([owner.read('Flow'), other.read('Flow')], [0, 1])
  assert.equal(owner.tryActivate(owner.readGrants()[0], other).status, 'Succeeded')
  assert.deepEqual([owner.read('Flow'), other.read('Flow')], [0, 0])
  run.dispose()
})

test('a later lock does not start on a prior debit and different prices keep different keys', () => {
  const bell = s.ability(
    'Bell',
    s.commit('Prepare', price),
    s.after(s.seconds(1)),
    s.commit('Play', s.pay(s.cost('Echo', 1)), { cooldown: lock.id }),
  )
  const view = s.inspect(bell)
  assert.deepEqual(view.instructions[0].step, { op: 'commit', key: 'Prepare', parts: ['Cost'] })
  const run = compileGame(content(bell, lock), options).create(),
    north = run.processor(runtime).actor('North')
  assert.equal(north.tryActivate(north.readGrants()[0]).status, 'Succeeded')
  assert.deepEqual([north.read('Echo'), north.readTagCount('Cooldown.Bell')], [4, 0])
  run.advanceTo(1)
  assert.deepEqual([north.read('Echo'), north.readTagCount('Cooldown.Bell')], [3, 1])
  run.dispose()
})

test('a receipt name may not alias another debit, an expanded loop or a generated key', () => {
  for (const steps of [
    [s.repeat(2, s.commit('Buy', price))],
    [s.commit('Payment.1', price), s.transaction(price, s.cue('Paid'))],
    [s.cooldown(s.seconds(1)), s.commit('Finish', price)],
  ] as const) {
    const result = s.libraryResult(s.ability('Twice', steps[0], ...steps.slice(1)))
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'spells.DuplicatePayment')
  }
  const result = s.libraryResult(
    s.ability('Twice', s.commit('Buy', price, { cooldown: lock }), s.cooldown(s.seconds(2))),
  )
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'spells.DuplicateCooldown')
})
