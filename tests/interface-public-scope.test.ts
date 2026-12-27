import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import {
  createInterfaceHost,
  type InterfaceReply,
  type PublicReceipt,
  type PublicTarget,
} from 'everlight-engine/interface'
import { openExample } from '../examples/interface-intent/live.js'
import { openShop, shopInterface, stockGoal } from '../examples/interface-intent/shop.js'

const get = { op: 'get', id: 'counter' } as const
const buy = (basis: string, inputId = 'in-one') =>
  ({ op: 'run', id: 'counter', action: 'buy', value: 2, basis, inputId }) as const
const unavailable = { ok: false, error: { code: 'interface.unavailable' } }
const stale = { ok: false, error: { code: 'interface.stale' } }

function value<T = PublicTarget>(reply: InterfaceReply) {
  assert.ok(reply.ok, JSON.stringify(reply))
  return reply.value as T
}

// Simulate an owner recycling its observation buffer rather than replacing it on each read.
function mutableOwner(t: TestContext) {
  const shop = openShop()
  const snapshot = { ...shop.viewer('Ada').client.observe() }
  const host = createInterfaceHost({
    counter: {
      title: 'Shop',
      definition: shopInterface,
      arguments: { buy: { unit: 'item' } },
      test: { field: 'items', unit: 'item', atLeast: stockGoal },
    },
  })
  t.after(() => {
    host.close()
    shop.close()
  })
  let writes = 0
  const client = host.connect({
    subject: 'Ada',
    control: true,
    targets: {
      counter: {
        observe: () => snapshot,
        submit() {
          writes++
          return { status: 'applied', delivery: 'delivered' }
        },
      },
    },
  })
  return { snapshot, call: client.call, writes: () => writes }
}

test('P2-B · a recycled observation cannot preserve fields or a grant revoked without a revision', (t) => {
  const { snapshot, call, writes } = mutableOwner(t)
  const original = value(call(get))
  assert.equal(original.view.fields.cash.value, 20)
  snapshot.values = { stock: 8 }
  snapshot.actions = {}
  snapshot.condition = null
  delete snapshot.goal
  delete snapshot.version
  assert.deepEqual(call(get), stale)
  assert.equal(call(buy(original.basis!)).ok, false)
  assert.equal(writes(), 0)
  snapshot.revision++
  const current = value(call(get))
  assert.deepEqual(Object.keys(current.view.fields), ['stock'])
  assert.equal(current.view.condition, null)
  assert.deepEqual(current.view.actions, {})
  assert.equal(current.canSubmit, false)
  assert.equal(current.basis, undefined)
})

test('P2-B · a changed generation cannot inherit a receipt, input or active basis', (t) => {
  const { snapshot, call, writes } = mutableOwner(t)
  const input = buy(value(call(get)).basis!)
  const { ref } = value<PublicReceipt>(call(input))
  assert.deepEqual(value(call(get)).requests, [ref])
  snapshot.generation++
  assert.equal(call(get).ok, false)
  assert.equal(call({ op: 'request', ref }).ok, false)
  assert.equal(call(input).ok, false)
  assert.equal(call(buy(input.basis, 'in-next')).ok, false)
  assert.equal(writes(), 1)
})

test('P2-A · closing a second session cannot invalidate the first player’s unchanged purchase', (t) => {
  const game = openExample()
  t.after(game.close)
  const a = game.connect('Ada', true)
  const b = game.connect('Ada', false)
  const original = value(a.call(get))
  assert.strictEqual(value(b.call(get)).view, original.view)
  b.close()
  assert.equal(value<PublicReceipt>(a.call(buy(original.basis!))).status, 'applied')
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-B · alternating equal subject and revision with distinct effective grants keeps both readable', (t) => {
  const game = openExample()
  t.after(game.close)
  const restricted = game.connect('Ada', true)
  const full = game.connect('Ada', true)
  restricted.authenticate('Ada', true)
  full.authenticate('Ada')
  for (let i = 0; i < 3; i++) {
    const limited = value(restricted.call(get))
    const all = value(full.call(get))
    assert.deepEqual(limited.view.source, all.view.source)
    assert.deepEqual(Object.keys(limited.view.fields), ['stock'])
    assert.deepEqual(limited.view.actions, {})
    assert.equal(limited.basis, undefined)
    assert.equal(all.view.fields.cash.value, 20)
    assert.ok(all.basis)
  }
  assert.equal(game.stats().builds, 2)
})

test('P2-B · a revoked delegate cannot inspect or reconcile the original pending request', (t) => {
  const game = openExample({ loseReply: true })
  t.after(game.close)
  const helper = game.connect('helper', true)
  const ref = game.delegate()
  const order = game.shop.propose()
  assert.deepEqual(helper.call({ op: 'request', ref }), { ok: true, value: { ref, status: 'unknown' } })
  order.current.delegate = 'Bo'
  assert.deepEqual(helper.call({ op: 'request', ref }), unavailable)
  assert.deepEqual(helper.call({ op: 'confirm', ref }), unavailable)
  assert.deepEqual(game.connect('Bo', true).call({ op: 'confirm', ref }), unavailable)
  assert.equal(order.approval.read().reserved.coin, 8)
  assert.equal(order.approval.read().spent.coin, 0)
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-A · independent owner confirmation updates the public receipt once while the view stays fixed', (t) => {
  const game = openExample({ loseReply: true, failDelivery: true })
  t.after(game.close)
  const ada = game.connect('Ada', false)
  const ref = game.delegate()
  const receipt = () => value<PublicReceipt>(ada.call({ op: 'request', ref }))
  const before = value(ada.call(get))
  assert.equal(receipt().status, 'unknown')
  assert.equal(game.shop.propose().confirm('helper', 'R1'), 'applied')
  const settled = receipt()
  assert.equal(settled.status, 'applied')
  assert.equal(settled.delivery, 'failed')
  assert.equal(settled.resultRevision, 1)
  assert.deepEqual(receipt(), settled)
  assert.strictEqual(value(ada.call(get)).view, before.view)
  assert.equal(game.stats().confirmations, 0)
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-B · same-subject reauthentication drops queued data and old bases but retains consumed inputs', (t) => {
  const game = openExample()
  t.after(game.close)
  const ada = game.connect('Ada', true)
  const first = buy(value(ada.call(get)).basis!)
  const applied = ada.call(first)
  assert.equal(value<PublicReceipt>(applied).status, 'applied')
  const saved = value(ada.call(get))
  const delayed = ada.defer(get)
  ada.authenticate('Ada')
  assert.equal(delayed(), undefined)
  const fresh = value(ada.call(get))
  assert.ok(fresh.basis)
  assert.notEqual(fresh.basis, saved.basis)
  assert.deepEqual(ada.call(buy(saved.basis!, 'in-next')), stale)
  assert.deepEqual(ada.call({ ...first, basis: fresh.basis }), applied)
  assert.deepEqual(game.shop.counter.outputs, [2])
})
