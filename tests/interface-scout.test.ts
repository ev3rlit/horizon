import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, type Output } from '../packages/engine/src/composition/index.js'
import { compileDomain } from '../packages/engine/src/domains/index.js'
import { judgeGoal } from 'everlight-engine/interface'
import {
  compileScout,
  demoScout,
  mountScoutHud,
  probeScout,
  scoutSpec,
} from '../examples/interface-intent/scout.js'

const second = 1_000_000
const defaults = compileScout()

test('P0-A · the same JSON rules and predicate serve independent scouts', (t) => {
  const { world, predicate } = defaults
  const copy = compileDomain(JSON.parse(JSON.stringify(world.ir)))
  const goal = copy.game.predicate('Scout', JSON.parse(JSON.stringify(predicate.ir)))
  assert.ok(goal.ok)
  assert.deepEqual(goal.value.reads, predicate.reads)
  assert.deepEqual(
    goal.value.reads.toSorted(),
    scoutSpec.goal.fields.map((key) => scoutSpec.target + '.' + key).toSorted(),
  )
  const outputs: string[] = []
  const a = defaults.open('a')
  const b = defaults.open('b', { publish: (name) => outputs.push(name) })
  t.after(() => {
    a.close()
    b.close()
  })
  const before = b.port.observe()
  assert.ok(a.port.invoke('heal', 'potion', 1))
  assert.equal(a.port.observe().condition, true)
  assert.deepEqual(b.port.observe(), before)
  assert.equal(b.history.length, 1)
  assert.deepEqual(outputs, [])
})

test('P0-B · the rounded HUD shows 80% both times while its goal agrees with the owner', (t) => {
  const scout = compileScout({ initial: 799, maxHp: 1000 }).open('threshold')
  const hud = mountScoutHud(scout)
  t.after(() => {
    hud.close()
    scout.close()
  })
  const view = () => [
    hud.screen.item('percent')?.text,
    hud.screen.item('health')?.ratio,
    hud.screen.item('status')?.text,
    scout.port.observe().condition,
  ]
  assert.deepEqual(view(), ['80%', 0.799, '미달', false])
  scout.change(1)
  assert.deepEqual(view(), ['80%', 0.8, '달성', true])
})

for (const potions of [1, 0])
  test('P0-C · UI, gamepad, structured input and direct use with ' + potions + ' potion(s)', (t) => {
    const setup = compileScout({ potions })
    const outputs: Output[] = []
    // No port, subscription, HUD or intent on the control path.
    const direct = setup.world.create({ onEmit: (event) => outputs.push(event) })
    t.after(() => direct.run.dispose())
    const expected = direct.act('potion')
    assert.equal(expected.ok, potions === 1)
    if (!expected.ok) assert.equal(expected.error.code, 'empty')
    assert.equal(direct.run.read(ref('Scout', 'hp')), 50 + potions * 30)
    assert.deepEqual(
      outputs.map((e) => [e.name, e.value]),
      potions
        ? [
            ['consumed', 0],
            ['healed', 80],
          ]
        : [],
    )
    for (const via of ['button', 'pad', 'structured'] as const) {
      const scout = setup.open(via)
      const hud = mountScoutHud(scout)
      t.after(() => {
        hud.close()
        scout.close()
      })
      const accepted =
        via === 'structured' ? scout.port.invoke('input', 'potion', 1) : hud.drink('input', via)
      assert.equal(accepted, expected.ok)
      assert.deepEqual(scout.receipts, [expected])
      // The same physical input also reached a second adapter.
      scout.port.invoke('input', 'potion', 1)
      assert.equal(scout.receipts.length, 1)
      assert.deepEqual(
        { ...scout.port.observe().values },
        { hp: 50 + potions * 30, maxHp: 100, potions: 0, mana: 1 },
      )
    }
  })

test('P1-A · an applied command, an immediate goal and a one-second goal are independent', (t) => {
  for (const [initial, maxHp, healed, reached] of [
    [40, 100, 70, 'missed'],
    [50, 100, 80, 'met'],
    [50, 120, 80, 'missed'],
  ] as const) {
    const scout = compileScout({ initial, maxHp }).open('scout')
    t.after(scout.close)
    assert.ok(scout.port.invoke('input', 'potion', 1))
    assert.equal(scout.port.observe().values.hp, healed)
    assert.equal(judgeGoal('at', scout.history, 0, true), reached)
    scout.change(-10, 1)
    assert.equal(scout.port.observe().values.hp, healed - 10)
    assert.equal(judgeGoal('at', scout.history, second, true), 'missed')
    assert.equal(judgeGoal('reach', scout.history, second, true), reached)
  }
})

test('P1-B · planning spends nothing, only an approved potion may spend a resource', (t) => {
  const scout = defaults.open('plans')
  t.after(scout.close)
  const before = scout.port.observe()
  const spell = scout.propose('spell')
  const potion = scout.propose('potion')
  assert.equal(spell.forecast.hp, 90)
  assert.equal(potion.forecast.hp, 80)
  assert.equal(potion.read().status, 'proposed')
  assert.notEqual(potion.submit('Helper', 'unapproved').status, 'accepted')
  assert.ok(spell.approve('Ada'))
  assert.equal(spell.submit('Helper', 'cast').status, 'rejected')
  assert.deepEqual(scout.port.observe(), before)
  assert.deepEqual(scout.receipts, [])
  assert.ok(potion.approve('Ada'))
  assert.equal(potion.submit('Helper', 'drink').status, 'accepted')
  const result = potion.commit('drink')
  assert.equal(result.status, 'applied')
  assert.equal(result.spent.potions, 1)
  assert.equal(result.spent.mana, 0)
  assert.deepEqual(potion.commit('drink'), result)
  assert.equal(scout.receipts.length, 1)
  assert.deepEqual({ ...scout.port.observe().values }, { hp: 80, maxHp: 100, mana: 1, potions: 0 })
})

test('P1-B · failed output and HUD delivery keep the committed action and charge', (t) => {
  const scout = defaults.open('offline', {
    publish() {
      throw Error('device offline')
    },
  })
  t.after(scout.close)
  scout.port.subscribe((sample) => {
    if (sample.commit) throw Error('HUD offline')
  })
  const plan = scout.propose('potion')
  assert.ok(plan.approve('Ada'))
  assert.equal(plan.submit('Helper', 'drink').status, 'accepted')
  const result = plan.commit('drink')
  assert.equal(result.status, 'applied')
  assert.equal(result.spent.potions, 1)
  const receipt = scout.receipts[0]
  assert.ok(!receipt.ok)
  assert.equal(receipt.error.context.committed, true)
  assert.equal(scout.port.stats().deliveryFailures, 1)
  assert.equal(scout.port.observe().values.hp, 80)
  assert.deepEqual(plan.commit('drink'), result)
  assert.equal(scout.receipts.length, 1)
})

test('P1-B · a satisfied delegated goal skips the action, a direct action still works', (t) => {
  const scout = compileScout({ initial: 80 }).open('done')
  t.after(scout.close)
  const plan = scout.propose('potion')
  assert.ok(plan.approve('Ada'))
  assert.equal(plan.submit('Helper', 'skip').requests, 0)
  assert.equal(scout.port.observe().values.potions, 1)
  assert.ok(scout.port.invoke('player', 'potion', 1))
  assert.equal(scout.port.observe().values.potions, 0)
})

test('P1-C · equal timestamps retain order and a missing middle sample cannot prove maintenance', (t) => {
  const setup = compileScout({ initial: 80 })
  for (const first of [-20, 20]) {
    const scout = setup.open('same-time')
    t.after(scout.close)
    scout.change(first, 1)
    scout.change(-first, 1)
    const { history } = scout
    assert.deepEqual(
      history.map((x) => [x.timeUs, x.values.hp]),
      [
        [0, 80],
        [second, 80 + first],
        [second, 80],
      ],
    )
    assert.equal(judgeGoal('at', history, second, true), 'met')
    assert.equal(judgeGoal('maintain', history, second, true), first < 0 ? 'missed' : 'met')
    const gap = [history[0], history[2]]
    assert.equal(judgeGoal('maintain', gap, second, false), 'pending')
    assert.equal(judgeGoal('maintain', gap, second, true), 'unknown')
  }
})

test('P1-D · a restored effect needs the original request link to establish completion', () => {
  for (const request of [11, 22]) {
    const saved = JSON.parse(JSON.stringify(defaults.defer('battle', request)))
    const proved = defaults.resume(saved, 'battle', request)
    assert.equal(proved.completion, 'met')
    assert.equal(proved.effect?.value, request)
    assert.equal(proved.effect?.time, 1)
    assert.equal(defaults.resume(saved, 'battle', 33 - request).completion, 'unknown')
    assert.equal(defaults.resume(saved, 'other', request).completion, 'unknown')
    const other = defaults.defer('battle', 33 - request)
    assert.equal(
      defaults.resume({ ...saved, snapshot: other.snapshot }, 'battle', request).completion,
      'unknown',
    )
    const unrelated = defaults.defer('other', request)
    const swapped = defaults.resume({ ...saved, snapshot: unrelated.snapshot }, 'battle', request)
    assert.equal(swapped.hp, 80)
    assert.equal(swapped.completion, 'unknown')
    assert.equal(swapped.effect, undefined)
    delete saved.link
    const missing = defaults.resume(saved, 'battle', request)
    assert.deepEqual(
      [proved.hp, missing.hp, missing.recovered, missing.completion],
      [80, 80, true, 'unknown'],
    )
  }
})

test('P1-D · an intervening input during queue delivery invalidates the approved recovery', (t) => {
  for (const immediate of [true, false]) {
    const scout = compileScout({ initial: 55 }).open('queue')
    t.after(scout.close)
    scout.queueDamage(5)
    const plan = scout.propose('potion')
    assert.equal(plan.forecast.hp, 80)
    assert.ok(plan.approve('Ada'))
    assert.equal(plan.submit('Helper', 'drink').status, 'accepted')
    scout.port.subscribe(({ commit }) => {
      if (commit !== 1) return
      if (immediate) scout.change(-15)
      else scout.queueDamage(15)
    })
    assert.equal(plan.commit('drink').status, 'rejected')
    assert.equal(plan.read().spent.potions, 0)
    assert.equal(plan.read().reserved.potions, 0)
    assert.equal(scout.port.observe().values.potions, 1)
    assert.equal(scout.preview('potion').hp, 65)
    assert.deepEqual(scout.receipts, [])
  }
})

test('P1-D · the exact reviewed queue permits one recovery after its inputs', (t) => {
  const scout = compileScout({ initial: 55 }).open('queue')
  t.after(scout.close)
  scout.queueDamage(2, 3)
  const plan = scout.propose('potion')
  assert.equal(plan.forecast.hp, 80)
  assert.ok(plan.approve('Ada'))
  assert.equal(plan.submit('Helper', 'drink').status, 'accepted')
  assert.equal(plan.commit('drink').status, 'applied')
  assert.deepEqual(
    scout.history.map((s) => s.values.hp),
    [55, 53, 50, 80],
  )
  assert.equal(plan.read().spent.potions, 1)
  assert.equal(scout.receipts.length, 1)
})

test('P1-D · revalidate after queued damage and keep the preview off live output sinks', (t) => {
  // Trap every live external route without doing any I/O or awarding anything.
  const effects = { file: 0, send: 0, reward: 0 }
  const publish = (name: string) => {
    effects.file++
    effects.send++
    if (name === 'healed') effects.reward++
  }
  const scout = defaults.open('battle', { publish })
  t.after(scout.close)
  const before = scout.port.observe()
  const plan = scout.propose('potion')
  assert.equal(plan.forecast.hp, 80)
  assert.ok(plan.approve('Ada'))
  assert.equal(plan.submit('Helper', 'heal').status, 'accepted')
  scout.queueDamage(15)
  assert.equal(scout.preview('potion').hp, 65)
  assert.equal(plan.commit('heal').status, 'rejected')
  assert.equal(plan.read().spent.potions, 0)
  assert.deepEqual(scout.port.observe(), before)
  assert.deepEqual(scout.receipts, [])
  assert.deepEqual(effects, { file: 0, send: 0, reward: 0 })
  const unsupported = defaults.open('unsafe', { publish, isolated: false })
  t.after(unsupported.close)
  assert.throws(() => unsupported.preview('potion'), /preview.unsupported/)
  assert.deepEqual(unsupported.receipts, [])
  assert.deepEqual(effects, { file: 0, send: 0, reward: 0 })
  const live = defaults.open('control', { publish })
  t.after(live.close)
  assert.ok(live.port.invoke('drink', 'potion', 1))
  assert.deepEqual(effects, { file: 2, send: 2, reward: 1 })
})

test('P1-D · replacing one queued input invalidates an approved plan without changing queue length', (t) => {
  const scout = compileScout({ initial: 55 }).open('queue')
  t.after(scout.close)
  scout.queueDamage(5)
  const plan = scout.propose('potion')
  assert.equal(plan.forecast.hp, 80)
  assert.ok(plan.approve('Ada'))
  assert.equal(plan.submit('Helper', 'drink').status, 'accepted')
  scout.queueDamage(15)
  const changed = scout.preview('potion')
  assert.equal(changed.pending.length, plan.forecast.pending.length)
  assert.equal(changed.hp, 70)
  assert.equal(plan.commit('drink').status, 'rejected')
  assert.equal(scout.port.observe().values.potions, 1)
  assert.equal(scout.receipts.length, 0)
})

test('P1-B · headless execution and probe read the committed owner outcome', (t) => {
  const demo = demoScout()
  assert.equal(demo.delivery, 'delivered')
  assert.deepEqual(demo.evidence, [
    { commit: 0, timeUs: 0, condition: false },
    { commit: 1, timeUs: 0, condition: true },
    { commit: 2, timeUs: second, condition: false },
  ])
  assert.deepEqual(
    [demo.immediate.values.hp, demo.final.values.hp, demo.reach, demo.at],
    [80, 70, 'met', 'missed'],
  )
  const probe = probeScout()
  t.after(probe.close)
  const published = probe.stats()
  assert.deepEqual(
    [published.evaluatedCommit, published.commitEvaluations, published.records],
    [1, 1, 2],
  )
  const samples = Array.from({ length: 8 }, () => probe.read())
  assert.ok(samples.every((v) => v.condition && v.values.hp === 80 && v.commit === samples[0].commit))
  assert.deepEqual(probe.stats(), published)
})
