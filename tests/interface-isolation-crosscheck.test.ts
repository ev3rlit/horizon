import assert from 'node:assert/strict'
import test from 'node:test'
import { compileInterface, judgeGoal } from 'everlight-engine/interface'
import { compileScout, scoutSpec } from '../examples/interface-intent/scout.js'
import { openShop, shopInterface } from '../examples/interface-intent/shop.js'

test('P0-A · equal unit labels cannot turn mana into a health denominator', () => {
  for (const spec of [scoutSpec, shopInterface]) {
    const roundTrip = JSON.parse(JSON.stringify(spec))
    assert.deepEqual(compileInterface(roundTrip).definition, spec)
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
