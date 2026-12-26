import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { openDelegatedScout } from '../examples/interface-intent/delegated-scout.js'
import { compileRecovery, hp } from '../examples/interface-intent/scout-domain.js'
import { scoutSpec } from '../examples/interface-intent/scout.js'
import { ref } from '../packages/engine/src/composition/index.js'

const initial = { hp: 50, potions: 1, mana: 1, satisfied: false, events: [] }
const zero = { potions: 0, mana: 0 }

function approved(t: TestContext, mode: 'fixed' | 'scope', replacements: 0 | 1 = 0) {
  const battle = openDelegatedScout(mode, replacements)
  t.after(battle.close)
  const { host } = battle
  const station = host.review('Ada', 'Heal')
  assert.ok(station)
  assert.equal(station.selected.action, 'station')
  assert.equal(station.planRevision, 1)
  if (mode === 'scope') {
    assert.deepEqual(
      station.scope?.candidates.map((s) => s.action),
      ['station', 'potion'],
    )
    assert.equal(station.scope?.limit, replacements)
  } else assert.equal(station.scope, undefined)
  assert.ok(host.approve('Ada', station))
  return { ...battle, station }
}

test('P3-B · proposal-only forecasts use isolated battles and grant no execution', async (t) => {
  const battle = openDelegatedScout('proposal')
  t.after(battle.close)
  const { host } = battle
  const before = host.read()
  assert.deepEqual(battle.preview('Helper', 'station'), {
    hp: 80,
    potions: 1,
    mana: 1,
    available: true,
    satisfied: true,
  })
  assert.deepEqual(battle.preview('Helper', 'potion'), {
    hp: 80,
    potions: 0,
    mana: 1,
    available: true,
    satisfied: true,
  })
  assert.deepEqual(battle.preview('Helper', 'spell'), {
    hp: 90,
    potions: 1,
    mana: 0,
    available: true,
    satisfied: true,
  })
  assert.equal(battle.preview('Other', 'potion'), undefined)
  assert.ok(host.intent('Reader'))
  assert.equal(battle.preview('Reader', 'potion'), undefined)
  assert.deepEqual(host.read(), before)
  const review = host.review('Ada', 'Heal')
  assert.ok(review)
  assert.equal(host.approve('Helper', review), false)
  assert.equal(host.approve('Ada', review), false)
  assert.equal(host.check('Helper', review, 'check'), false)
  assert.equal(host.submit('Helper', 'R', review), 'denied')
  assert.equal(await battle.commit('R'), 'denied')
  assert.equal(host.read().requests, 0)
  assert.equal(host.read().replacements, 0)
  assert.deepEqual(battle.state(), initial)
  assert.ok(host.revoke('Ada'))
  assert.equal(battle.preview('Helper', 'potion'), undefined)
})

for (const mode of ['fixed', 'scope'] as const) {
  test(
    'P3-B · ' + mode + ' approval uses an open station once without consuming anything',
    async (t) => {
      const battle = approved(t, mode)
      const { host, station } = battle
      assert.ok(host.check('Helper', station, 'check'))
      assert.equal(host.submit('Helper', 'R', station), 'accepted')
      assert.deepEqual(host.read().reserved, zero)
      assert.equal(await battle.commit('R'), 'applied')
      assert.equal(await battle.commit('R'), 'applied')
      assert.deepEqual(battle.state(), {
        hp: 80,
        potions: 1,
        mana: 1,
        satisfied: true,
        events: ['healed'],
      })
      const { spent, requests, replacements, orders } = host.read()
      assert.deepEqual([spent, requests, replacements], [zero, 1, 0])
      assert.deepEqual(orders[0].evidence?.effects, ['hp.add', 'healed.emit'])
    },
  )
  test('P3-B · ' + mode + ' without an explicit substitution cannot fall back to a potion', (t) => {
    const battle = approved(t, mode)
    const { host, station } = battle
    assert.ok(host.check('Helper', station, 'check'))
    battle.closeStation()
    assert.equal(host.replace('Helper', 'Heal', 'potion'), undefined)
    assert.equal(host.submit('Helper', 'R', station), 'rejected')
    assert.deepEqual([host.read().requests, host.read().replacements], [0, 0])
    assert.deepEqual(battle.state(), initial)
  })
}

test('P3-B · a closed station allows one pre-admission substitution with a fresh prerequisite', async (t) => {
  const battle = approved(t, 'scope', 1)
  const { host, station } = battle
  assert.ok(host.check('Helper', station, 'check'))
  assert.equal(host.replace('Helper', 'Heal', 'potion'), undefined)
  battle.closeStation()
  assert.equal(host.replace('Helper', 'Heal', 'spell'), undefined)
  assert.equal(host.replace('Other', 'Heal', 'potion'), undefined)
  const potion = host.replace('Helper', 'Heal', 'potion')
  assert.ok(potion)
  assert.equal(potion.selected.action, 'potion')
  assert.equal(potion.planRevision, 2)
  assert.equal(potion.revision, station.revision)
  assert.equal(host.replace('Helper', 'Heal', 'station'), undefined)
  assert.equal(host.check('Helper', station, 'check'), false)
  assert.equal(host.submit('Helper', 'old', station), 'conflict')
  assert.equal(host.submit('Helper', 'no-check', potion), 'rejected')
  assert.ok(host.check('Helper', potion, 'check'))
  assert.deepEqual([host.read().requests, host.read().reserved, host.read().spent], [0, zero, zero])
  assert.equal(host.submit('Helper', 'R', potion), 'accepted')
  assert.deepEqual(host.read().reserved, { potions: 1, mana: 0 })
  assert.equal(await battle.commit('R'), 'applied')
  const applied = host.read()
  assert.equal(await battle.commit('R'), 'applied')
  assert.deepEqual(host.read(), applied)
  assert.deepEqual(
    [applied.requests, applied.replacements, applied.reserved, applied.spent],
    [1, 1, zero, { potions: 1, mana: 0 }],
  )
  assert.deepEqual(applied.orders[0].evidence?.effects, scoutSpec.actions.potion.effects)
  assert.deepEqual(battle.state(), {
    hp: 80,
    potions: 0,
    mana: 1,
    satisfied: true,
    events: ['consumed', 'healed'],
  })
})

test('P3-B · a manual revision requires the owner to approve the new plan and repeat its check', async (t) => {
  const battle = approved(t, 'scope')
  const { host, station } = battle
  assert.ok(host.check('Helper', station, 'check'))
  assert.equal(host.revise('Helper', station, 'potion'), false)
  assert.equal(host.revise('Ada', station, 'spell'), false)
  assert.ok(host.revise('Ada', station, 'potion'))
  const potion = host.review('Ada', 'Heal')
  assert.ok(potion)
  assert.equal(potion.planRevision, 2)
  assert.equal(host.approve('Helper', potion), false)
  assert.equal(host.approve('Ada', structuredClone(potion)), false)
  assert.equal(host.submit('Helper', 'old', station), 'conflict')
  assert.equal(host.submit('Helper', 'new', potion), 'denied')
  assert.ok(host.approve('Ada', potion))
  assert.equal(host.submit('Helper', 'unchecked', potion), 'rejected')
  assert.ok(host.check('Helper', potion, 'check'))
  assert.equal(host.submit('Helper', 'R', potion), 'accepted')
  assert.equal(await battle.commit('R'), 'applied')
  assert.equal(host.read().replacements, 0)
  assert.deepEqual(host.read().spent, { potions: 1, mana: 0 })
})

test('P3-B · a closed station after admission cannot change the original method', async (t) => {
  const battle = approved(t, 'scope', 1)
  const { host, station } = battle
  assert.ok(host.check('Helper', station, 'check'))
  assert.equal(host.submit('Helper', 'R', station), 'accepted')
  battle.closeStation()
  assert.equal(host.replace('Helper', 'Heal', 'potion'), undefined)
  assert.equal(await battle.commit('R'), 'rejected')
  assert.equal(host.replace('Helper', 'Heal', 'potion'), undefined)
  const { requests, replacements, spent } = host.read()
  assert.deepEqual([requests, replacements, spent], [1, 0, zero])
  assert.deepEqual(battle.state(), initial)
})

test('P3-B · a valid check cannot be lent to another caller, target, method, quantity or effect', (t) => {
  const battle = approved(t, 'scope', 1)
  const { host, station } = battle
  assert.equal(host.check('Helper', station, 'unrelated'), false)
  assert.equal(host.submit('Helper', 'missing', station), 'rejected')
  assert.ok(host.check('Helper', station, 'check'))
  assert.equal(host.submit('Other', 'delegated', station), 'denied')
  const changes = [
    { action: 'spell' },
    { action: 'potion' },
    { target: 'Ally' },
    { value: 2 },
    { requires: [] },
    { limits: { potions: 1, mana: 1 } },
    { effects: [...station.selected.effects, 'move'] },
  ]
  for (const [i, patch] of changes.entries()) {
    const forged = { ...station, selected: { ...station.selected, ...patch } }
    assert.equal(host.submit('Helper', 'attempt-' + i, forged), 'conflict')
  }
  assert.equal(host.read().requests, 0)
  assert.deepEqual(host.read().reserved, zero)
  assert.deepEqual(battle.state(), initial)
  // The original game still offers the spell directly, but no station.
  assert.deepEqual(Object.keys(scoutSpec.actions), ['potion', 'spell'])
  const direct = compileRecovery().world.create()
  t.after(() => direct.run.dispose())
  assert.ok(direct.act('spell').ok)
  assert.deepEqual([direct.run.read(hp), direct.run.read(ref('Scout', 'mana'))], [90, 0])
})

test('P3-B · changed health or expiration after admission prevents potion use and releases it', async (t) => {
  for (const condition of ['damage', 'satisfied', 'expired'] as const) {
    const battle = approved(t, 'scope', 1)
    const { host } = battle
    battle.closeStation()
    const potion = host.replace('Helper', 'Heal', 'potion')
    assert.ok(potion)
    assert.ok(host.check('Helper', potion, 'check'))
    assert.equal(host.submit('Helper', 'R', potion), 'accepted')
    if (condition === 'expired') battle.advanceToTick(1_000_000)
    else battle.changeHp(condition === 'damage' ? -15 : 30)
    const before = battle.state()
    assert.equal(await battle.commit('R'), 'rejected')
    assert.deepEqual(battle.state(), before)
    assert.deepEqual([host.read().requests, host.read().reserved, host.read().spent], [1, zero, zero])
  }
})
