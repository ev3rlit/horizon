import assert from 'node:assert/strict'
import test from 'node:test'
import { judgeGoal } from 'everlight-engine/interface'
import { ref, type Output } from '../packages/engine/src/composition/index.js'
import { compileScout, mountScoutHud } from '../examples/interface-intent/scout.js'

// Compute the 4/5 boundary in integers, independently of the linked predicate and rounded HUD.
const recovered = (hp: number, maxHp: number) => 5 * hp >= 4 * maxHp
const verdict = (ok: boolean) => (ok ? 'met' : 'missed')
const second = 1_000_000

test('P0-B/C · P1-A · reconstruct health from one physical input, inventory and ordered damage', (t) => {
  for (const [initial, maxHp] of [
    [40, 100],
    [50, 100],
    [50, 120],
    [769, 1000],
    [770, 1000],
  ]) {
    // Leave a spare potion so a duplicate activation cannot be masked by empty stock.
    const potions = 2
    const scout = compileScout({ initial, maxHp, potions }).open('battle')
    const hud = mountScoutHud(scout)
    t.after(() => {
      hud.close()
      scout.close()
    })
    assert.ok(hud.drink('press', 'pad'))
    assert.equal(scout.port.invoke('press', 'potion', 1), false)
    const { values } = scout.port.observe()
    const consumed = potions - values.potions
    assert.equal(consumed, 1)
    const healed = initial + consumed * 30
    assert.deepEqual(values, { hp: healed, maxHp, mana: 1, potions: potions - 1 })
    const [receipt] = scout.receipts
    assert.equal(scout.receipts.length, 1)
    assert.ok(receipt.ok)
    assert.deepEqual(
      receipt.value.outputs.map(({ name, value }) => [name, value]),
      [
        ['consumed', potions - 1],
        ['healed', healed],
      ],
    )
    const goal = recovered(healed, maxHp)
    assert.equal(hud.screen.item('status')?.text, goal ? '달성' : '미달')
    scout.change(-10, 1)
    const final = healed - 10
    assert.equal(scout.port.observe().values.hp, final)
    assert.equal(judgeGoal('at', scout.history, 0, true), verdict(goal))
    assert.equal(judgeGoal('reach', scout.history, second, true), verdict(goal))
    assert.equal(judgeGoal('at', scout.history, second, true), verdict(recovered(final, maxHp)))
  }
})

test('P1-C · compare equal-time commits and a repair one microsecond beyond the deadline', (t) => {
  const initial = 80
  const setup = compileScout({ initial })
  for (const delta of [-20, 20]) {
    for (const lag of [0, 1]) {
      const scout = setup.open('deadline')
      t.after(scout.close)
      scout.change(delta, 1)
      scout.change(-delta, (second + lag) / second)
      const hp = [initial, initial + delta, initial]
      const times = [0, second, second + lag]
      const { history } = scout
      assert.deepEqual(
        history.map((s) => [s.commit, s.timeUs, s.values.hp]),
        hp.map((value, i) => [i, times[i], value]),
      )
      const eligible = hp.filter((_, i) => times[i] <= second)
      assert.equal(judgeGoal('at', history, second, true), verdict(recovered(eligible.at(-1)!, 100)))
      assert.equal(
        judgeGoal('maintain', history, second, true),
        verdict(eligible.every((value) => recovered(value, 100))),
      )
      const gap = [history[0], history[2]]
      assert.equal(judgeGoal('maintain', gap, second, false), 'pending')
      assert.equal(judgeGoal('maintain', gap, second, true), 'unknown')
      assert.equal(judgeGoal('at', gap, second, true), lag ? 'unknown' : 'met')
    }
  }
})

test('P1-B/D · reordered damage invalidates approval even with identical projected health', (t) => {
  const published: string[] = []
  const initial = 65
  const scout = compileScout({ initial, potions: 2 }).open('queue', {
    publish: (name) => published.push(name),
  })
  t.after(scout.close)
  scout.queueDamage(5, 10)
  const old = scout.propose('potion')
  assert.ok(old.approve('Ada'))
  assert.equal(old.submit('Helper', 'first').status, 'accepted')
  scout.queueDamage(10, 5)
  const afterDamage = initial - 10 - 5
  assert.equal(old.forecast.hp, afterDamage + 30)
  assert.equal(scout.preview('potion').hp, afterDamage + 30)
  assert.equal(old.commit('first').status, 'rejected')
  assert.deepEqual(old.read().spent, { mana: 0, potions: 0 })
  const spell = scout.propose('spell')
  assert.equal(spell.forecast.hp, afterDamage + 40)
  assert.ok(spell.approve('Ada'))
  assert.equal(spell.submit('Helper', 'spell').status, 'rejected')
  assert.deepEqual(scout.port.observe().values, { hp: initial, maxHp: 100, mana: 1, potions: 2 })
  assert.deepEqual(scout.receipts, [])
  assert.deepEqual(published, [])

  // Reach the same live publisher after a new approval and replay the receipt.
  const fresh = scout.propose('potion')
  assert.ok(fresh.approve('Ada'))
  assert.equal(fresh.submit('Helper', 'second').status, 'accepted')
  const result = fresh.commit('second')
  assert.deepEqual(fresh.commit('second'), result)
  assert.equal(result.status, 'applied')
  assert.equal(result.requests, 1)
  assert.equal(scout.receipts.length, 1)
  assert.deepEqual(result.spent, { mana: 0, potions: 1 })
  assert.deepEqual(
    scout.history.map((s) => s.values.hp),
    [initial, initial - 10, afterDamage, afterDamage + 30],
  )
  assert.deepEqual(scout.port.observe().values, {
    hp: afterDamage + 30,
    maxHp: 100,
    mana: 1,
    potions: 1,
  })
  assert.deepEqual(published, ['consumed', 'healed'])
})

test('P1-D · resolve the saved event at the deadline independently of the percentage and request link', () => {
  const hp = ref('Scout', 'hp')
  for (const [initial, maxHp] of [
    [40, 100],
    [50, 100],
    [50, 120],
  ]) {
    const setup = compileScout({ initial, maxHp })
    for (const request of [11, 22]) {
      const saved: ReturnType<typeof setup.defer> = JSON.parse(
        JSON.stringify(setup.defer('battle', request)),
      )
      const expected = initial + 30
      // Replay the engine snapshot without the example's correlation record or goal evaluator.
      const outputs: Output[] = []
      const run = setup.world.game.restore(saved.snapshot.game, {
        onEmit: (event) => outputs.push(event),
      })
      try {
        run.advanceTo((second - 1) / second)
        assert.equal(run.read(hp), initial)
        assert.equal(outputs.length, 0)
        run.advanceTo(1)
        assert.equal(run.read(hp), expected)
        assert.deepEqual(
          outputs.map((e) => [e.time, e.name, e.entity, e.value]),
          [[1, 'resolved', 'Scout', request]],
        )
      } finally {
        run.dispose()
      }
      const proved = setup.resume(saved, 'battle', request)
      assert.equal(proved.hp, expected)
      assert.equal(proved.recovered, recovered(expected, maxHp))
      assert.equal(proved.completion, 'met')
      assert.deepEqual(proved.effect, outputs[0])
      const { snapshot, link } = saved
      for (const unproven of [
        { snapshot },
        { snapshot, link: { ...link, generation: link.generation + 1 } },
        { snapshot, link: { ...link, target: 'Other' } },
      ]) {
        const outcome = setup.resume(unproven, 'battle', request)
        assert.equal(outcome.hp, expected)
        assert.equal(outcome.recovered, recovered(expected, maxHp))
        assert.equal(outcome.completion, 'unknown')
        assert.equal(outcome.effect, undefined)
      }
    }
  }
})

test('P1-B/D · editing the returned forecast cannot authorize new damage or touch live sinks', (t) => {
  const initial = 50
  const potions = 2
  const setup = compileScout({ initial, potions })
  // Instrument only the live output boundary. No actual file, network or reward service is used.
  const effects = { file: 0, send: 0, reward: 0 }
  const publish = (name: string) => {
    effects.file++
    effects.send++
    if (name === 'healed') effects.reward++
  }
  const scout = setup.open('battle', { publish })
  const unsupported = setup.open('unsafe', { publish, isolated: false })
  t.after(scout.close)
  t.after(unsupported.close)
  assert.throws(() => unsupported.propose('potion'), /preview.unsupported/)
  const old = scout.propose('potion')
  assert.equal(old.forecast.hp, initial + 30)
  assert.ok(old.approve('Ada'))
  assert.equal(old.submit('Helper', 'old').status, 'accepted')
  scout.queueDamage(15)
  const changed = scout.preview('potion')
  assert.equal(changed.hp, initial - 15 + 30)
  assert.equal(changed.satisfied, recovered(initial - 15 + 30, 100))
  // Try to retrofit the public copy with the new input while keeping the old success flag.
  old.forecast.pending.push(-15)
  assert.equal(old.commit('old').status, 'rejected')
  assert.deepEqual(old.read().reserved, { mana: 0, potions: 0 })
  assert.deepEqual(old.read().spent, { mana: 0, potions: 0 })
  assert.deepEqual(scout.port.observe().values, { hp: initial, maxHp: 100, mana: 1, potions })
  assert.equal(scout.receipts.length, 0)
  assert.deepEqual(effects, { file: 0, send: 0, reward: 0 })

  // Positive control on the same run and publisher. Spare stock would allow a second action.
  scout.queueDamage()
  const approved = scout.propose('potion')
  assert.ok(approved.approve('Ada'))
  assert.equal(approved.submit('Helper', 'fresh').status, 'accepted')
  const result = approved.commit('fresh')
  assert.equal(result.status, 'applied')
  const done = scout.propose('potion')
  assert.ok(done.approve('Ada'))
  assert.equal(done.submit('Helper', 'skip').requests, 0)
  const { values } = scout.port.observe()
  const consumed = potions - values.potions
  assert.equal(consumed, 1)
  assert.deepEqual(result.spent, { mana: 0, potions: consumed })
  assert.equal(values.hp, initial + 30 * consumed)
  assert.equal(values.mana, 1)
  assert.equal(scout.receipts.length, 1)
  assert.deepEqual(effects, { file: 2, send: 2, reward: 1 })
})
