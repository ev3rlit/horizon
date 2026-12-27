import assert from 'node:assert/strict'
import test from 'node:test'
import { compileInterface, judgeGoal, type InterfaceSnapshot } from 'everlight-engine/interface'
import { compileScout, mountScoutHud, scoutSpec } from '../examples/interface-intent/scout.js'
import { directScout } from '../examples/interface-intent/scout-domain.js'
import { openShop, shopInterface } from '../examples/interface-intent/shop.js'

test('P0-A · equal unit labels cannot turn mana into a health denominator', () => {
  for (const spec of [scoutSpec, shopInterface]) {
    const roundTrip = JSON.parse(JSON.stringify(spec))
    assert.deepEqual(compileInterface(roundTrip).definition, spec)
  }
  const { predicate } = compileScout()
  assert.deepEqual(predicate.reads.toSorted(), ['Scout.hp', 'Scout.maxHp'])
  assert.deepEqual(shopInterface.goal.fields, ['items'])
  for (const [key, value] of [
    ['clock', 'shop'],
    ['unit', 'coin'],
  ] as const) {
    const maxHp = { ...scoutSpec.fields.maxHp, [key]: value }
    const fields = { ...scoutSpec.fields, maxHp }
    assert.throws(
      () => compileInterface({ ...scoutSpec, fields }),
      key === 'unit' ? /goal.ratio.1/ : /fields.maxHp.clock/,
    )
  }
  assert.equal(scoutSpec.fields.hp.unit, scoutSpec.fields.mana.unit)
  const mixed = { ...scoutSpec.goal, fields: ['hp', 'mana'], ratio: ['hp', 'mana'] as const }
  assert.throws(() => compileInterface({ ...scoutSpec, goal: mixed }), /goal.ratio.1/)
})

test('P0-A/C · the same input ID can cross independent runs, but evidence cannot', (t) => {
  const setup = compileScout()
  function open(run: string) {
    const events: string[] = []
    const scout = setup.open(run, { publish: (name) => events.push(name) })
    const shop = openShop({ session: run })
    t.after(scout.close)
    t.after(shop.close)
    const { client } = shop.viewer('Ada')
    return { scout, events, client, counter: shop.counter }
  }
  const north = open('North')
  const south = open('South')
  const untouchedScout = south.scout.port.observe()
  const untouchedShop = north.client.observe()
  assert.ok(north.scout.port.invoke('input', 'potion', 1))
  assert.ok(south.client.buy('input', 2))
  assert.deepEqual(south.scout.port.observe(), untouchedScout)
  assert.deepEqual(north.client.observe(), untouchedShop)
  assert.deepEqual(south.events, [])
  assert.deepEqual(north.counter.outputs, [])
  const healed = north.scout.port.observe()
  const bought = south.client.observe()
  for (const [start, end] of [
    [untouchedScout, healed],
    [untouchedShop, bought],
  ])
    assert.throws(() => judgeGoal('reach', [start, end], 0, true), /samples.1.run/)

  assert.ok(south.scout.port.invoke('input', 'potion', 1))
  assert.ok(north.client.buy('input', 2))
  for (const { scout, events, client, counter } of [north, south]) {
    assert.equal(scout.port.invoke('input', 'potion', 1), false)
    assert.equal(client.buy('input', 2), false)
    assert.deepEqual(events, ['consumed', 'healed'])
    assert.deepEqual(counter.outputs, [2])
    assert.deepEqual(scout.port.observe().values, { hp: 50 + 30, maxHp: 100, mana: 1, potions: 0 })
    assert.deepEqual(counter.state(), { stock: 8 - 2, cash: 20 - 2 * 4, items: 2 })
  }
})

test('P0-B · the rounded percentage loses information on crossings in both directions', (t) => {
  const scout = compileScout({ initial: 799, maxHp: 1000 }).open('boundary')
  const hud = mountScoutHud(scout)
  t.after(() => {
    hud.close()
    scout.close()
  })
  let hp = 799
  for (const delta of [0, 1, -1]) {
    if (delta) scout.change(delta)
    hp += delta
    const met = hp * 5 >= 1000 * 4
    const view = scout.port.observe()
    assert.equal(hud.screen.item('percent')?.text, '80%')
    assert.equal(hud.screen.item('status')?.text, met ? '달성' : '미달')
    assert.equal(view.condition, met)
    assert.equal(view.values.hp, hp)
  }
  assert.equal(scout.history.length, 3)
})

test('P0-A/B · two valid misses cannot be spliced into a hit across commits or generations', (t) => {
  const states = [
    { hp: 799, maxHp: 1000 },
    { hp: 719, maxHp: 900 },
  ]
  const reads = ['Scout.hp', 'Scout.maxHp']
  let commit = 0
  let interrupt = false
  const owner = {
    run: 'boundary',
    generation: 2,
    reads,
    access: () => ({ subject: 'Ada', revision: 1, fields: ['hp', 'maxHp'], actions: [] }),
    stamp: () => ({ commit, timeUs: 0 }),
    read: (id: string) => {
      if (id === 'maxHp' && interrupt) commit = 1
      return id === 'hp' ? states[commit].hp : states[commit].maxHp
    },
    condition: () => states[commit].hp * 5 >= states[commit].maxHp * 4,
    act: () => false,
  }
  const fields = { ...scoutSpec.fields, maxHp: { ...scoutSpec.fields.maxHp, generation: 2 } }
  const linked = compileInterface({ ...scoutSpec, fields })
  assert.throws(() => linked.open({ ...owner, generation: 1 }), /fields.maxHp.generation/)
  assert.throws(() => linked.open({ ...owner, reads: ['Scout.hp', 'Scout.mana'] }), /goal.fields/)
  const port = linked.open(owner)
  t.after(port.close)
  assert.equal(port.observe().condition, false)
  assert.ok(states[0].hp * 5 >= states[1].maxHp * 4)
  interrupt = true
  const mixed = port.observe()
  assert.equal(mixed.condition, null)
  assert.deepEqual(mixed.values, {})
  assert.equal(mixed.goal, undefined)
  interrupt = false
  assert.deepEqual(port.observe().values, states[1])
  assert.equal(port.observe().condition, false)
})

test('P0-C · one physical input seen by all adapter pairs stays single even on rejection', () => {
  const adapters = ['button', 'pad', 'structured'] as const
  for (const potions of [0, 1]) {
    const setup = compileScout({ potions })
    const direct = directScout(50, 100, potions)
    assert.equal(direct.command.ok, potions === 1)
    if (direct.command.ok) {
      assert.deepEqual(
        direct.command.value.outputs.map(({ name, value }) => [name, value]),
        [
          ['consumed', 0],
          ['healed', 50 + 30],
        ],
      )
    } else assert.equal(direct.command.error.code, 'empty')
    for (const first of adapters)
      for (const second of adapters) {
        if (first === second) continue
        const scout = setup.open(first + '-' + second)
        const hud = mountScoutHud(scout)
        const use = (via: (typeof adapters)[number]) =>
          via === 'structured' ? scout.port.invoke('same', 'potion', 1) : hud.drink('same', via)
        try {
          assert.equal(use(first), potions === 1)
          assert.equal(use(second), false)
          assert.deepEqual(scout.receipts, [direct.command])
          assert.deepEqual(scout.port.observe().values, {
            hp: 50 + 30 * potions,
            maxHp: 100,
            potions: 0,
            mana: 1,
          })
        } finally {
          hud.close()
          scout.close()
        }
      }
  }
})

test('P0-D · an older frame cannot repopulate a spectator view or survive reauthentication', (t) => {
  const shop = openShop()
  t.after(shop.close)
  const view = shop.viewer('Ada')
  const buyer = shop.viewer('Ada')
  const events: InterfaceSnapshot[] = []
  const stop = view.client.subscribe((v) => events.push(v))
  const original = events[0]
  assert.deepEqual(original.values, { stock: 8, cash: 20, items: 0 })
  assert.deepEqual([original.actions.buy.min, original.actions.buy.max], [1, 3])
  assert.doesNotMatch(JSON.stringify(original), /unitPrice|internal|insufficient/)
  const oldAda = view.frame()
  view.authenticate('Bo')
  const oldBo = view.frame()
  const spectator = (snapshot: InterfaceSnapshot, stock: number) => {
    assert.deepEqual(snapshot.values, { stock })
    assert.deepEqual(snapshot.actions, {})
    assert.equal(snapshot.subject, 'Bo')
    assert.equal(snapshot.condition, null)
    assert.doesNotMatch(
      JSON.stringify(snapshot),
      /Ada|cash|items|unitPrice|internal|buy|insufficient|goal/,
    )
  }
  spectator(events[1], 8)
  const leaked = { ...events[1], values: original.values }
  assert.throws(() => spectator(leaked, 8), assert.AssertionError)
  const diagnostic = { ...events[1], reason: 'internal.inventory' }
  assert.throws(() => spectator(diagnostic, 8), assert.AssertionError)
  assert.deepEqual(view.client.buyResult('blocked', 2), { accepted: false })
  assert.equal(buyer.client.buy('first', 2), true)
  spectator(events[2], 6)
  assert.equal(oldAda(), false)
  assert.equal(events.length, 3)
  view.authenticate('Ada')
  assert.equal(oldAda(), false)
  assert.equal(oldBo(), false)
  assert.deepEqual(events[3].values, { stock: 6, cash: 12, items: 2 })
  assert.equal(view.frame()(), true)
  view.authenticate('Bo')
  assert.equal(oldBo(), false)
  spectator(view.client.observe(), 6)
  const queued = view.frame()
  stop()
  const count = events.length
  assert.equal(buyer.client.buy('second', 1), true)
  assert.equal(events.length, count)
  view.close()
  assert.equal(queued(), false)
  assert.deepEqual(shop.counter.outputs, [2, 1])
})
