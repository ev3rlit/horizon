import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceHost, type PublicTarget } from 'everlight-engine/interface'
import { openLiveExample } from '../examples/interface-intent/live.js'
import { openShop, shopInterface, stockGoal } from '../examples/interface-intent/shop.js'
import { attachTools } from '../examples/interface-intent/transport.js'

test('One delegated purchase is visible through both protocols without granting settlement to a reader', async (t) => {
  const game = openLiveExample({ loseReply: true })
  const viewer = game.shop.viewer('Ada')
  const bound = createInterfaceHost({
    counter: {
      title: 'Shop',
      definition: shopInterface,
      test: { field: 'items', atLeast: stockGoal, unit: 'item' },
      arguments: { buy: { unit: 'item' } },
    },
  })
  const client = bound.connect({
    subject: 'Ada',
    control: false,
    targets: { counter: { observe: viewer.client.observe } },
  })
  const tools = attachTools({ ...client, readOnly: true })
  t.after(async () => {
    await tools.close()
    bound.close()
    game.close()
  })

  const id = game.ids.shop
  const reader = game.host.attach('Ada', true).connection
  const helper = game.host.attach('helper').connection
  const resolve = { op: 'resolve', id, ref: 'R1' }
  async function compare(items: number, cash: number) {
    const read = reader.call({ op: 'read', id })
    assert.ok(read.ok)
    const reply = await tools.cli(['get', 'interface', 'counter'])
    assert.equal(reply.code, 0)
    const { view, canSubmit, basis } = reply.json.value as PublicTarget
    assert.equal(canSubmit, false)
    assert.equal(basis, undefined)
    const values = Object.fromEntries(Object.entries(view.fields).map(([k, v]) => [k, v.value]))
    assert.deepEqual(values, (read.value as { values: unknown }).values)
    assert.deepEqual([values.items, values.cash, view.condition], [items, cash, items >= stockGoal])
  }

  await compare(0, 20)
  game.approve()
  game.execute()
  await compare(2, 12)
  assert.equal(reader.call(resolve).ok, false)
  assert.equal(game.order.report().ledger.reserved.coin, 8)
  assert.equal(helper.call(resolve).ok, true)
  assert.equal(helper.call(resolve).ok, true)
  await compare(2, 12)
  assert.equal(game.order.report().ledger.spent.coin, 8)
  assert.deepEqual(game.shop.counter.outputs, [2])
  viewer.authenticate('Bo')
  assert.equal(client.call({ op: 'get', id: 'counter' }).ok, false)
})

test('A listener purchasing again cannot replace the first order’s commit or delivery', (t) => {
  const shop = openShop()
  t.after(shop.close)
  const viewer = shop.viewer('Ada')
  let second: ReturnType<typeof viewer.purchase> | undefined
  viewer.client.subscribe(({ commit }) => {
    if (commit === 1) second = viewer.purchase('second', 1)
  })
  const first = viewer.purchase('first', 2)
  assert.ok(first.accepted && second?.accepted)
  assert.deepEqual([first.commit, second.commit], [1, 2])
  assert.deepEqual([first.delivery, second.delivery], ['delivered', 'delivered'])
  assert.deepEqual(shop.counter.outputs, [2, 1])
})
