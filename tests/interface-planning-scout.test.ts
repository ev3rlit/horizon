import assert from 'node:assert/strict'
import test from 'node:test'
import { openPlannedScout } from '../examples/interface-intent/planned-scout.js'

test('P4-A · explicit and ranked selection share the goal, costs, grant, deadline and read-only port', (t) => {
  const s = openPlannedScout()
  t.after(s.close)
  const before = s.host.read()
  const stage = s.state()
  const frames: number[] = []
  s.port.subscribe(({ commit }) => frames.push(commit))
  for (const strategy of ['explicit', 'best'] as const) {
    for (const order of [
      ['potion', 'spell'],
      ['spell', 'potion'],
    ] as const) {
      const report = s.compare({ strategy, order })
      assert.equal(report.stop, 'complete')
      assert.equal(report.selected, 'potion')
      assert.deepEqual(
        report.candidates.map((row) => row.id),
        order,
      )
      assert.deepEqual(
        s.sorted(false).map((row) => [row.hp, row.cost, row.reason]),
        [
          [80, { potions: 1, mana: 0 }, undefined],
          [90, { potions: 0, mana: 1 }, 'limit'],
        ],
      )
      assert.deepEqual(s.host.read(), before)
      assert.deepEqual(s.state(), stage)
      assert.equal(s.throughUs, 1_000_000)
      assert.equal(s.expiresUs, 1_000_000)
    }
  }
  assert.equal(s.simulations(), 8)
  assert.deepEqual(frames, [0])
  assert.deepEqual(s.port.observe().actions, {})
  assert.equal(s.port.invoke('spend', 'spell', 1), false)
  assert.deepEqual(s.state(), stage)
})

test('P4-B · a bounded search records both the inspected and unchecked methods without authorizing fallback', async (t) => {
  const s = openPlannedScout()
  t.after(s.close)
  const partial = s.compare({ limit: 1, order: ['spell', 'potion'] })
  assert.equal(partial.stop, 'limit')
  assert.deepEqual(partial.unchecked, ['potion'])
  assert.equal(partial.candidates[0].reason, 'limit')
  assert.equal(partial.selected, undefined)
  assert.equal(s.simulations(), 1)
  assert.equal(s.approve(), false)
  assert.equal(await s.apply(), 'rejected')
  assert.equal(s.host.read().requests, 0)
  const eligible = s.compare({ limit: 1 })
  assert.equal(eligible.selected, 'potion')
  assert.equal(eligible.stop, 'limit')
  assert.deepEqual(eligible.unchecked, ['spell'])
  assert.equal(await s.apply(), 'rejected')
})

test('P4-D · reorder eight times without replay, then change a single preceding input at the same tick', async (t) => {
  const s = openPlannedScout()
  t.after(s.close)
  s.replaceDamage([0])
  const before = s.state()
  assert.equal(s.compare().selected, 'potion')
  assert.ok(s.approve())
  const review = s.host.review('Ada', 'Heal')!
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(
      s.sorted(i % 2 === 0).map((c) => c.hp),
      i % 2 === 0 ? [90, 80] : [80, 90],
    )
    assert.equal(s.simulations(), 2)
    assert.ok(s.approved())
  }
  s.replaceDamage([15])
  assert.equal(s.approved(), false)
  assert.equal(s.host.check('Helper', review, 'check'), false)
  assert.equal(await s.apply(), 'stale')
  assert.deepEqual(
    s.sorted(false).map((c) => [c.hp, c.reason]),
    [
      [65, 'unmet'],
      [75, 'limit'],
    ],
  )
  assert.equal(s.simulations(), 4)
  assert.equal(s.approve(), false)
  assert.equal(await s.apply(), 'rejected')
  assert.deepEqual(s.state(), before)
  assert.equal(s.host.read().requests, 0)
  assert.deepEqual(s.host.read().spent, { potions: 0, mana: 0 })
})

test('P4-D · changed yet sufficient prediction needs review and executes only the approved command on the live owner', async (t) => {
  const s = openPlannedScout(60)
  t.after(s.close)
  s.replaceDamage([0])
  const before = s.state()
  s.compare()
  assert.ok(s.approve())
  s.replaceDamage([5])
  assert.equal(await s.apply(), 'stale')
  assert.equal(await s.apply(), 'rejected')
  assert.deepEqual(s.state(), before)
  assert.equal(s.sorted(false)[0].hp, 85)
  assert.ok(s.approve())
  assert.equal(await s.apply(), 'applied')
  assert.equal(s.state().hp, 85)
  assert.equal(s.state().potions, 0)
  assert.equal(s.state().mana, 1)
})

test('P4-D · changing policy or cancelling can never widen approval into a spell', async (t) => {
  const s = openPlannedScout()
  t.after(s.close)
  s.compare()
  assert.ok(s.approve())
  assert.equal(s.host.revise('Ada', s.host.review('Ada', 'Heal')!, 'spell'), false)
  assert.equal(s.host.replace('Helper', 'Heal', 'spell'), undefined)
  assert.ok(s.host.revoke('Ada'))
  assert.equal(s.approved(), false)
  assert.equal(await s.apply(), 'rejected')
  assert.equal(s.state().hp, 50)
  assert.equal(s.state().mana, 1)
  assert.equal(s.host.read().requests, 0)
})

test('P4-D · selected preview is executed once, P2 sees a single new commit and P3 charges the original grant', async (t) => {
  const s = openPlannedScout()
  t.after(s.close)
  const samples: number[] = []
  s.port.subscribe((sample) => samples.push(sample.values.hp))
  const comparison = s.compare()
  assert.throws(() => {
    comparison.selected = 'spell'
  })
  assert.throws(() => {
    comparison.candidates[0].cost.potions = 0
  })
  assert.equal(await s.apply(), 'rejected')
  assert.ok(s.approve())
  assert.equal(s.approve(), false)
  const first = s.apply()
  assert.equal(await s.apply(), 'conflict')
  assert.equal(await first, 'applied')
  assert.equal(await s.apply(), 'applied')
  assert.equal(s.simulations(), 2)
  assert.deepEqual(samples, [50, 80])
  assert.equal(s.port.observe().subject, 'Ada')
  assert.equal(s.port.observe().commit, 1)
  assert.deepEqual(s.state(), {
    hp: 80,
    maxHp: 100,
    potions: 0,
    mana: 1,
    events: ['consumed', 'healed'],
    satisfied: true,
    generation: 1,
    timeUs: 100_000,
    commit: 1,
  })
  assert.equal(s.host.read().requests, 1)
  assert.deepEqual(s.host.read().spent, { potions: 1, mana: 0 })
  assert.deepEqual(s.host.read().reserved, { potions: 0, mana: 0 })
  assert.equal(s.host.read().orders[0].review.intent, 'recover')
  assert.equal(s.host.read().orders[0].review.revision, 1)
  assert.equal(s.host.read().orders[0].review.selected.action, 'potion')
})
