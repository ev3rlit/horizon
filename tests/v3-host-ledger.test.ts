import assert from 'node:assert/strict'
import test from 'node:test'
import { createDelegationHost } from 'everlight-engine/interface'
import { memoryStore } from '../packages/engine/src/persistence/index.js'
import { openDelegatedShop } from '../examples/interface-intent/delegated-shop.js'
import { executePurchase, inspectPurchase, shopGrant } from '../examples/interface-intent/shop-grant.js'
import { openCounter, value } from '../examples/interface-intent/shop-network.js'
import { reviewOrder } from '../examples/interface-v3/host.js'

test('P3-3 · a read-only panel keeps approval, six-coin reservations compete and only the holder can commit', async (t) => {
  for (const change of ['commit', 'edit', 'cancel', 'revoke']) {
    const counter = openCounter()
    t.after(counter.close)
    value(counter.host.send('reprice', 3, 'Counter'))
    const host = createDelegationHost(shopGrant(inspectPurchase(counter), { race: true }))
    const [a, b] = ['A', 'B'].map((plan) => {
      const review = host.review('Ada', plan)!
      assert.ok(host.approve('Ada', review))
      return review
    })
    for (const [ticket, id] of [
      [a, 'A'],
      [b, 'B'],
    ] as const)
      assert.equal(host.submit('helper', id, ticket), id === 'A' ? 'accepted' : 'rejected')
    const read = () => reviewOrder(host.order('Ada', 'A')!)
    const baseline = host.read()
    assert.equal(baseline.requests, 1)
    assert.equal(baseline.reserved.coin, 6)
    for (let i = 0; i < 8; i++) {
      const panel = reviewOrder(host.order('Ada', 'A')!, i % 2 === 0 ? 'inline' : 'block')
      assert.deepEqual([panel.reserved, panel.spent, panel.status], [6, '확인 불가', 'accepted'])
    }
    assert.deepEqual(host.read(), baseline)
    const helper = reviewOrder(host.order('helper', 'A')!)
    assert.ok(!('reserved' in helper) && !('spent' in helper))
    if (change === 'edit') assert.ok(host.edit('Ada', { revision: 3, replace: { quantity: 1 } }).ok)
    if (change === 'revoke') assert.ok(host.revoke('Ada'))
    if (change === 'cancel') assert.ok(host.cancel('Ada', 'A'))
    const commit = () =>
      host.commit('helper', 'A', (order, cost) => executePurchase(counter, order, cost))
    const committed = change === 'commit'
    for (let n = 0; n < 2; n++) assert.equal((await commit()) === 'applied', committed)
    assert.equal(read().spent, committed ? 6 : 0)
    assert.equal(read().reserved, 0)
    assert.deepEqual(counter.outputs, committed ? [2] : [])
    assert.equal(counter.state().cash, committed ? 14 : 20)
  }
})

test('P3-3 · transfer one accepted order to the next generation and reopen the paid order without repeating it', async (t) => {
  const store = memoryStore()
  const original = await openDelegatedShop(store)
  await original.advance(100_000)
  const review = await original.approve()
  assert.equal(await original.submit(review), 'accepted')
  const generation = original.generation
  await original.close()
  const current = await openDelegatedShop(store, { resume: true })
  const read = async (shop: typeof current) => {
    const projected = value(await shop.owner.transact(shop.generation, (h) => h.order('Ada', 'R1')))
    assert.ok(projected)
    return reviewOrder(projected)
  }
  assert.equal((await read(current)).reserved, 8)
  assert.equal(
    (await current.owner.transact(generation, () => assert.fail('old generation reached the owner'))).ok,
    false,
  )
  assert.notEqual(await current.submit(review, 'R2'), 'accepted')
  assert.notEqual(await current.commit(), 'applied')
  assert.equal(await current.resume(), true)
  assert.equal(await current.commit(), 'applied')
  const paid = await read(current)
  assert.deepEqual([paid.ref, paid.status, paid.reserved, paid.spent], ['R1', 'applied', 0, 8])
  await current.close()
  const restored = await openDelegatedShop(store, { resume: true })
  t.after(restored.close)
  for (let n = 0; n < 2; n++) {
    assert.equal(await restored.resolve(), 'applied')
    assert.deepEqual(await read(restored), paid)
  }
  const { cash, stock, items, outputs, delegation } = await restored.read()
  assert.deepEqual([cash, stock, items, outputs], [12, 6, 2, [2]])
  assert.equal(delegation.requests, 1)
})
