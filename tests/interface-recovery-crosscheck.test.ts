import assert from 'node:assert/strict'
import test from 'node:test'
import { judgeGoal } from 'everlight-engine/interface'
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
