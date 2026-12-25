import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { restoreGame, type ProcessorNotice } from '../../packages/engine/src/composition/index.js'
import {
  inspectAbility,
  spells,
  type Result,
  type CommitReceipt,
  type CueSignal,
} from '../../packages/engine/src/gameplay/index.js'
import { arena, cast, module, options, Silence } from '../../examples/phoenix/arena.js'
import { AncientFireRitual, Burning, FireRitual } from '../../examples/phoenix/ritual.js'

const serial = (input: unknown) => JSON.parse(JSON.stringify(input))
const ok = <T>(result: Result<T>) => {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    assert.fail(JSON.stringify(result))
  return result.value
}
type Run = ReturnType<ReturnType<typeof arena>['create']>
const people = (run: Run) => {
  const api = run.processor(module)
  return {
    api,
    mage: api.actor('Mage'),
    ogre: api.actor('Ogre'),
    scout: api.actor('Scout'),
    guard: api.actor('Guard'),
    ally: api.actor('Ally'),
  }
}
const clean = (run: Run) =>
  assert.deepEqual(run.processor(module).resources(), {
    owners: 5,
    scheduled: 0,
    subscriptions: 0,
    cues: 0,
    active: 0,
    completions: 0,
  })
const cases = [
  { recipe: FireRitual, mana: 40, hp: 200, pulses: 3, damage: 12, burst: 0, final: 119 },
  { recipe: AncientFireRitual, mana: 60, hp: 300, pulses: 5, damage: 18, burst: 100, final: 65 },
]
for (const { recipe, mana, hp, pulses, damage, burst, final } of cases) {
  const plan = arena(mana, hp)
  test(recipe.name + ' · a single seek visits all payment, impact, burn and expiry boundaries', () => {
    const whole: ProcessorNotice[] = [],
      stepped: ProcessorNotice[] = []
    const direct = plan.create({ seed: 81, onNotice: (n) => whole.push(n) })
    const split = plan.create({ seed: 81, onNotice: (n) => stepped.push(n) })
    for (const sim of [direct, split]) {
      const { mage, ogre } = people(sim)
      ok(cast(mage, ogre, recipe))
      assert.equal(sim.nextTick, 1000000)
    }
    direct.advanceTo(pulses + 8)
    for (let t = 1; t <= pulses + 5; t++) split.advanceTo(t)
    split.advanceTo(pulses + 8)
    assert.deepEqual(serial(whole), serial(stepped))
    assert.deepEqual(serial(direct.snapshot()), serial(split.snapshot()))
    assert.equal(people(direct).ogre.read('Health'), final)
    assert.equal(direct.nextTick, null)
    clean(direct)
    direct.dispose()
    split.dispose()
  })
  test(
    recipe.name + ' · costs, impact order, three burning stacks, final tick and exact cooldown',
    () => {
      const notices: ProcessorNotice[] = [],
        sounds: CueSignal[] = []
      const run = plan.create({ onNotice: (n) => notices.push(n) })
      const { mage, ogre, scout, guard, ally } = people(run)
      const connections = [mage, ogre, scout, guard, ally].map((actor) =>
        ok(actor.cues.subscribeWithSnapshot((signal) => sounds.push(signal))),
      )
      for (const link of connections) ok(link.resume())
      ok(cast(mage, ogre, recipe))
      assert.equal(mage.read('Mana'), mana - 10)
      assert.equal(mage.readTagCount('State.Channeling'), 1)
      assert.equal(cast(mage, ogre, recipe).status, 'Rejected')
      assert.equal(mage.read('Mana'), mana - 10)
      for (let i = 1; i <= pulses; i++) {
        run.advanceTo(i - 0.000001)
        assert.equal(ogre.read('Health'), hp - (i - 1) * damage)
        assert.equal(mage.readTagCount('Cooldown'), 0)
        assert.equal(ogre.readTagCount('State.Burning'), 0)
        run.advanceTo(i)
        assert.equal(mage.read('Mana'), mana - 10 * Math.min(i + 1, pulses))
        assert.equal(ogre.read('Health'), hp - damage * i - (i === pulses ? burst : 0))
        assert.equal(scout.read('Health'), hp - (i === pulses ? burst : 0))
        assert.equal(guard.read('Health'), hp)
        assert.equal(ally.read('Health'), hp)
      }
      const commits = notices
        .filter((n) => n.name === 'Committed')
        .map((n) => (n.value as { payload: CommitReceipt }).payload)
      assert.deepEqual(
        commits.map((c) => [c.key, c.parts]),
        [
          ...Array.from({ length: pulses }, (_, i) => ['Payment.' + (i + 1), ['Cost']]),
          ['Finish', ['Cooldown']],
        ],
      )
      assert.equal(mage.readTagCount('State.Channeling'), 0)
      assert.equal(mage.readTagCount('Cooldown.' + recipe.id), 1)
      assert.equal(mage.readTagCount('Cooldown'), 1)
      assert.equal(
        cast(mage, ogre, recipe).failures.some((f) => f.code === 'Cooldown'),
        true,
      )
      assert.equal(mage.read('Mana'), 10)
      const [burn] = ogre.snapshot().effects
      assert.deepEqual(
        [burn.definition, burn.stackCount, burn.sourceId, burn.duration, burn.period],
        [Burning.id, 3, mage.id, 5, 1],
      )
      assert.equal(scout.readTagCount('State.Burning'), 0)
      for (let tick = 1; tick <= 5; tick++) {
        run.advanceTo(pulses + tick)
        assert.equal(ogre.read('Health'), hp - damage * pulses - burst - 9 * tick)
        assert.equal(ogre.readTagCount('State.Burning'), tick === 5 ? 0 : 1)
      }
      assert.equal(ogre.read('Health'), final)
      assert.deepEqual(
        sounds.filter((s) => s.kind === 'Executed').map((s) => [s.targetId, s.cueTag]),
        [
          [mage.id, 'Fire.Raise'],
          ...Array.from({ length: pulses }, () => [ogre.id, 'Fire.Impact']),
          ...(burst
            ? [
                [ogre.id, 'Fire.Burst'],
                [scout.id, 'Fire.Burst'],
              ]
            : []),
          ...Array.from({ length: 5 }, () => [ogre.id, 'Fire.Flame']),
        ],
      )
      assert.deepEqual(
        sounds.filter((s) => s.kind !== 'Executed').map((s) => [s.kind, s.stacks]),
        [
          ['Added', 1],
          ['Updated', 2],
          ['Updated', 3],
          ['Removed', 3],
        ],
      )
      for (const link of connections) link.unsubscribe()
      run.advanceTo(pulses + 7.999999)
      assert.equal(mage.readTagCount('Cooldown'), 1)
      run.advanceTo(pulses + 8)
      assert.equal(mage.readTagCount('Cooldown'), 0)
      clean(run)
      run.dispose()
    },
  )
  test(recipe.name + ' · restore independently at 1.65, hit/silence refund only payment two', () => {
    const live = plan.create()
    const { mage, ogre } = people(live)
    ok(cast(mage, ogre, recipe))
    live.advanceTo(1.65)
    const save = serial(live.snapshot())
    assert.deepEqual([mage.read('Mana'), ogre.read('Health')], [mana - 20, hp - damage])
    for (const signal of ['Hit', 'Silence']) {
      const notices: ProcessorNotice[] = []
      const branch = restoreGame(serial(save), { onNotice: (n) => notices.push(n) }, options)
      const { mage: m, ogre: o, scout } = people(branch)
      assert.equal(notices.length, 0)
      const active = m.snapshot().activations[0].handle
      if (signal === 'Hit') ok(m.send({ tag: 'Hit.Physical' }))
      else ok(m.apply(Silence.id))
      assert.equal(m.read('Mana'), mana - 10)
      assert.equal(m.resourcesInUse().active, 0)
      assert.equal(m.readTagCount('State.Channeling'), 0)
      ok(m.compensate(active, 'Payment.2', 'Interrupt'))
      ok(m.compensate(active, 'Payment.2', 'Retry'))
      ok(m.send({ tag: 'Hit.Again' }))
      branch.advanceTo(pulses + 8)
      assert.deepEqual(
        [m.read('Mana'), o.read('Health'), scout.read('Health')],
        [mana - 10, hp - damage, hp],
      )
      assert.equal(m.readTagCount('Cooldown'), 0)
      assert.equal(o.readTagCount('State.Burning'), 0)
      assert.equal(
        notices.filter((n) => ['Executed', 'Committed', 'Activated'].includes(n.name)).length,
        0,
      )
      clean(branch)
      branch.dispose()
    }
    const lost = plan.restore(serial(save))
    const { mage: c, ogre: gone } = people(lost)
    ok(gone.dispose())
    lost.advanceTo(pulses + 8)
    assert.equal(c.read('Mana'), mana - 20)
    assert.equal(c.readTagCount('State.Channeling'), 0)
    assert.deepEqual(c.resourcesInUse(), { scheduled: 0, subscriptions: 0, cues: 0, active: 0 })
    lost.dispose()
    assert.deepEqual(serial(live.snapshot()), save)
    live.dispose()
  })
  test(
    recipe.name +
      ' · cold resume after every payment and effect tick matches the uninterrupted command and notice stream',
    () => {
      const original: ProcessorNotice[] = [],
        cold: ProcessorNotice[] = []
      const live = plan.create({ seed: 99, onNotice: (n) => original.push(n) })
      const { mage, ogre } = people(live)
      ok(cast(mage, ogre, recipe))
      original.length = 0
      let copy = restoreGame(serial(live.snapshot()), { onNotice: (n) => cold.push(n) }, options)
      for (let tick = 1; tick <= pulses + 8; tick++) {
        live.advanceTo(tick)
        copy.advanceTo(tick)
        assert.deepEqual(serial(cold), serial(original))
        assert.deepEqual(serial(copy.snapshot()), serial(live.snapshot()))
        const saved = serial(copy.snapshot())
        copy.dispose()
        original.length = cold.length = 0
        copy = restoreGame(saved, { onNotice: (n) => cold.push(n) }, options)
        assert.deepEqual(cold, [])
      }
      clean(live)
      clean(copy)
      live.dispose()
      copy.dispose()
    },
  )
}

test('exhaustion, entry silence and a final-tick interrupt leave no completion effects', () => {
  for (const [mana, reason, expected] of [
    [25, 'empty', [5, 176]],
    [40, 'mute', [40, 200]],
    [60, 'last', [20, 128]],
  ] as const) {
    const run = arena(mana).create()
    const { mage, ogre, scout } = people(run)
    if (reason === 'mute') ok(mage.apply(Silence.id))
    ok(cast(mage, ogre, reason === 'last' ? AncientFireRitual : FireRitual))
    for (let tick = 1; tick < 5; tick++) run.advanceTo(tick)
    if (reason === 'last') {
      run.advanceTo(4.999999)
      ok(mage.send({ tag: 'Hit' }))
    }
    run.advanceTo(6)
    assert.deepEqual([mage.read('Mana'), ogre.read('Health')], expected)
    assert.equal(scout.read('Health'), 200)
    assert.equal(ogre.readTagCount('State.Burning'), 0)
    assert.equal(mage.readTagCount('Cooldown'), 0)
    clean(run)
    run.dispose()
  }
})
test('the explosion follows live position after save and ignores allies, the reference and derivative have separate locks', () => {
  const plan = arena(100, 300),
    run = plan.create()
  const { mage, ogre } = people(run)
  ok(cast(mage, ogre, AncientFireRitual))
  for (let tick = 1; tick <= 4; tick++) run.advanceTo(tick)
  const copy = plan.restore(serial(run.snapshot()))
  const { mage: owner, scout, ogre: target } = people(copy)
  ok(scout.setBase('X', 15.501))
  copy.advanceTo(5)
  assert.equal(scout.read('Health'), 300)
  assert.equal(target.read('Health'), 110)
  assert.equal(owner.readTagCount('Cooldown.Fire.Ancient'), 1)
  assert.equal(owner.readTagCount('Cooldown.Fire.Ritual'), 0)
  assert.equal(cast(owner, target, AncientFireRitual).status, 'Rejected')
  ok(cast(owner, target, FireRitual))
  assert.equal(owner.read('Mana'), 40)
  copy.dispose()
  run.dispose()
})
test('the authoring layer has no callbacks or private execution path and preserves the reference relationship', () => {
  const content = spells.library(FireRitual, AncientFireRitual)
  for (const input of [
    serial([FireRitual, AncientFireRitual]),
    parse(stringify([FireRitual, AncientFireRitual])),
  ]) {
    const out = spells.libraryResult(...input)
    assert.ok(out.ok)
    assert.deepEqual(out.value, content)
  }
  assert.equal(
    inspectAbility(arena().ir, { kind: 'Ability', id: AncientFireRitual.id }).root,
    FireRitual.id,
  )
  for (const recipe of [FireRitual, AncientFireRitual]) {
    const info = spells.inspect(recipe)
    assert.equal(info.definition.data.implementation.id, 'everlight.sequence')
    assert.equal(info.definition.data.requiresTarget, true)
    const stacks = info.instructions.flatMap(({ step }) =>
      step.op === 'apply' && step.effect === Burning.id ? [step.stacks] : [],
    )
    assert.deepEqual(stacks, [3])
  }
})

test('a saved local clock wakes only after resume, rounds up a scaled deadline and drops the next on cancellation', () => {
  const plan = arena()
  const run = plan.create()
  const { mage, ogre } = people(run)
  ok(cast(mage, ogre, FireRitual))
  run.advanceTo(0.25)
  ok(mage.setPaused(true))
  assert.equal(run.nextTick, null)
  run.advanceTo(10.25)
  const copy = plan.restore(serial(run.snapshot()))
  const { mage: m, ogre: o } = people(copy)
  assert.equal(copy.nextTick, null)
  ok(m.setTimeScale(3))
  ok(m.setPaused(false))
  assert.equal(copy.nextTick, 10500000)
  copy.advanceTo(10.5)
  assert.equal(o.read('Health'), 188)
  assert.equal(copy.nextTick, 10833334)
  copy.advanceToTick(10833333)
  assert.equal(o.read('Health'), 188)
  copy.advanceToTick(10833334)
  assert.equal(o.read('Health'), 176)
  ok(m.send({ tag: 'Hit' }))
  assert.equal(copy.nextTick, null)
  assert.equal(m.read('Mana'), 20)
  clean(copy)
  copy.dispose()
  run.dispose()
})

test('a changed payment cursor or missing receipt cannot rewind or skip a paid pulse on restore', () => {
  const plan = arena(),
    run = plan.create()
  const { mage, ogre } = people(run)
  ok(cast(mage, ogre, FireRitual))
  run.advanceTo(1.65)
  const saved = serial(run.snapshot())
  assert.equal(saved.processors[0].state.actors[0].waits[0].payment, 'Payment.2')
  for (const corruption of ['back', 'skip', 'receipt', 'unbound', 'both']) {
    const altered = serial(saved)
    const actor = altered.processors[0].state.actors[0]
    if (corruption === 'receipt') actor.receipts.pop()
    else if (corruption === 'unbound') delete actor.waits[0].payment
    else {
      actor.waits[0].cursor = corruption === 'back' ? 2 : 8
      if (corruption === 'both') actor.waits[0].payment = 'Payment.3'
    }
    assert.throws(() => plan.restore(altered))
    assert.equal(run.rollback(altered).ok, false)
    assert.deepEqual(serial(run.snapshot()), saved)
  }
  run.advanceTo(11)
  assert.equal(mage.read('Mana'), 10)
  assert.equal(ogre.read('Health'), 119)
  clean(run)
  run.dispose()
})

test('two channelers on one target keep independent three-stack burns and expiry clocks', () => {
  const plan = arena(60, 300)
  const run = plan.create()
  const { mage, ogre, ally } = people(run)
  const grant = ok(ally.grant(FireRitual.id))
  ok(cast(mage, ogre, FireRitual))
  run.advanceTo(0.5)
  ok(ally.tryActivate(grant, ogre))
  run.advanceTo(3.5)
  const effects = ogre.snapshot().effects
  assert.deepEqual(
    effects.map((f) => [f.definition, f.sourceId, f.stackCount, f.remaining]),
    [
      [Burning.id, mage.id, 3, 4.5],
      [Burning.id, ally.id, 3, 5],
    ],
  )
  assert.equal(ogre.read('Health'), 228)
  const branch = plan.restore(serial(run.snapshot()))
  const { ogre: target } = people(branch)
  branch.advanceTo(8)
  assert.equal(target.read('Health'), 147)
  assert.equal(target.readTagCount('State.Burning'), 1)
  branch.advanceTo(8.5)
  assert.equal(target.read('Health'), 138)
  assert.equal(target.readTagCount('State.Burning'), 0)
  branch.advanceTo(11.5)
  clean(branch)
  branch.dispose()
  run.dispose()
})
