import assert from 'node:assert/strict'
import test from 'node:test'
import { openShop } from '../examples/interface-intent/shop'
import type { InterfaceSnapshot } from 'everlight-engine/interface'

type Counter = ReturnType<typeof openShop>['counter']

// Reconcile physical transfers and the customer's balance without consulting the intent report.
function checkTransfers(counter: Counter, initialItems: number, unitPrice: number, orders: number[]) {
  const units = orders.reduce((sum, n) => sum + n, 0)
  const debit = units * unitPrice
  const expected = { stock: 8 - units, cash: 20 - debit, items: initialItems + units }
  assert.deepEqual(counter.state(), expected)
  assert.deepEqual(counter.outputs, orders)
  return { expected, debit }
}

test('P1-E/F/H · a lost reply can hide a failed notification and a committed debit at the execution price', (t) => {
  const shop = openShop({ initialItems: 1, failDelivery: true, loseReply: true })
  t.after(shop.close)
  const { counter } = shop
  const order = shop.propose()
  assert.ok(order.approval.approve('Ada'))
  assert.equal(order.submit('helper', 'R1').reserved.coin, 2 * 4)
  shop.change('reprice', 3)
  order.execute('helper', 'R1')
  const { expected, debit } = checkTransfers(counter, 1, 3, [2])
  const lagging = counter.poll(20_000)
  assert.deepEqual(lagging, { timeUs: 20_000, sampleUs: 0, items: 1, cash: expected.cash })
  const pending = order.report()
  assert.deepEqual(pending.observation.values, expected)
  assert.equal(pending.delivery, 'unconfirmed')
  assert.equal(pending.evaluation.goal, 'met')
  assert.equal(pending.evaluation.verdict, 'pending')
  assert.equal(pending.ledger.reserved.coin, 8)
  assert.equal(order.submit('helper', 'R2').status, 'conflict')

  // Neither the old reservation nor this new quote can establish what was paid.
  shop.change('reprice', 5)
  order.current.revision++
  assert.equal(order.confirm('Bo', 'R1'), undefined)
  assert.equal(order.confirm('helper', 'R1'), 'applied')
  const settled = order.report()
  assert.ok(settled.receipt && !settled.receipt.result.ok)
  assert.equal(settled.receipt.result.error.context.committed, true)
  assert.equal(settled.delivery, 'failed')
  assert.equal(settled.result?.effects['cash.debit'], debit)
  assert.equal(settled.ledger.spent.coin, debit)
  assert.equal(settled.ledger.reserved.coin, 0)
  assert.equal(settled.ledger.revision, 3)
  assert.equal(settled.ledger.requests, 1)
  assert.equal(settled.evaluation.verdict, 'met')
  assert.deepEqual(counter.poll(50_000), {
    timeUs: 50_000,
    sampleUs: 50_000,
    items: expected.items,
    cash: expected.cash,
  })
  counter.reconnect()
  assert.equal(order.confirm('helper', 'R1'), 'applied')
  assert.deepEqual(order.approval.read(), settled.ledger)
  checkTransfers(counter, 1, 3, [2])
})

test('P1-G/H/I · stale approval leaves no transfer, and two independent writes fail a one-order audit', (t) => {
  const shop = openShop()
  t.after(shop.close)
  const order = shop.propose()
  const original = structuredClone(order.current)
  assert.ok(order.approval.approve('Ada'))
  assert.equal(order.submit('helper', 'old', original).status, 'accepted')
  order.current.revision++
  assert.equal(order.execute('helper', 'old')?.status, 'rejected')
  assert.equal(order.submit('helper', 'new', original).status, 'conflict')
  checkTransfers(shop.counter, 0, 4, [])

  // Direct commands provide a positive control for a duplicate purchase.
  const { client } = shop.viewer('Ada')
  assert.ok(client.buy('one', 2))
  checkTransfers(shop.counter, 0, 4, [2])
  assert.ok(client.buy('two', 2))
  assert.throws(() => checkTransfers(shop.counter, 0, 4, [2]), assert.AssertionError)
  checkTransfers(shop.counter, 0, 4, [2, 2])
})

test('P0-D · an in-flight authorization change redacts the committed purchase for the next subscriber', (t) => {
  const shop = openShop()
  t.after(shop.close)
  const viewer = shop.viewer('Ada')
  const { client } = viewer
  const late = viewer.frame()
  const views: InterfaceSnapshot[] = []
  client.subscribe((view) => {
    if (view.subject === 'Ada' && view.commit === 1) viewer.authenticate('Bo')
  })
  client.subscribe((view) => views.push(view))
  assert.ok(client.buy('purchase', 2))
  assert.equal(late(), false)
  assert.equal(client.buy('again', 2), false)
  checkTransfers(shop.counter, 0, 4, [2])
  const hidden = (view: InterfaceSnapshot) => {
    assert.equal(view.subject, 'Bo')
    assert.equal(view.revision, 1)
    assert.equal(view.commit, 1)
    assert.deepEqual(view.values, { stock: 6 })
    assert.deepEqual(view.actions, {})
    assert.equal(view.condition, null)
    assert.doesNotMatch(JSON.stringify(view), /cash|items|unitPrice|internal|buy|stockUp/)
  }
  assert.equal(views[0].subject, 'Ada')
  assert.ok(views.length > 1)
  for (const view of views.slice(1)) hidden(view)
  const publicView = client.observe()
  hidden(publicView)
  assert.throws(() => hidden({ ...publicView, values: shop.counter.state() }), assert.AssertionError)
})
