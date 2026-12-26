import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createDelegationHost, type DelegationPolicy } from 'everlight-engine/interface'
import { executePurchase, inspectPurchase, shopGrant } from '../examples/interface-intent/shop-grant.js'
import { openCounter, value } from '../examples/interface-intent/shop-network.js'

function race(t: TestContext, price = 3, scope = false) {
  const counter = openCounter()
  t.after(counter.close)
  const reprice = (n: number) => value(counter.host.send('reprice', n, 'Counter'))
  reprice(price)
  const policy = shopGrant(inspectPurchase(counter), { race: true, scope })
  const host = createDelegationHost(policy)
  function approve(id: string) {
    const r = host.review('Ada', id)!
    assert.ok(r)
    assert.equal(host.approve('helper', r), false)
    assert.equal(host.approve('Ada', structuredClone(r)), false)
    assert.ok(host.approve('Ada', r))
    assert.equal(host.approve('Ada', r), false)
    return r
  }
  const reviews = [approve('A'), approve('B')]
  const submit = (i: number, key = reviews[i].plan) => host.submit('helper', key, reviews[i])
  const commit = (key: string) =>
    host.commit('helper', key, (order, cost) => executePurchase(counter, order, cost))
  function ledger(n: number, h: number, s: number) {
    const x = host.read()
    assert.deepEqual([x.requests, x.reserved.coin, x.spent.coin], [n, h, s])
    assert.equal(
      x.orders.reduce((sum, o) => sum + o.reserved.coin, 0),
      h,
    )
    assert.equal(
      x.orders.reduce((sum, o) => sum + o.spent.coin, 0),
      s,
    )
    assert.ok(s + h <= 8)
    assert.equal(counter.state().cash, 20 - s)
  }
  return { host, counter, policy, submit, commit, reprice, reviews, ledger }
}

for (const scope of [false, true])
  for (const price of [3, 2])
    for (const i of [0, 1]) {
      test(
        'P3-C · ' + (scope ? 'scope' : 'fixed') + ' price ' + price + ' ' + (i ? 'B→A' : 'A→B'),
        async (t) => {
          const { host, submit, commit, counter, reviews, ledger } = race(t, price, scope)
          const first = reviews[i].plan,
            second = reviews[1 - i].plan
          const q = price * 2
          const n = price === 3 ? 1 : 2
          assert.equal(submit(i), 'accepted')
          assert.equal(submit(i), 'accepted')
          assert.equal(submit(i, 'retry'), 'conflict')
          assert.equal(submit(1 - i, first), 'conflict')
          ledger(1, q, 0)
          assert.equal(submit(1 - i), n === 1 ? 'rejected' : 'accepted')
          ledger(n, n * q, 0)
          if (n === 1) assert.equal(host.order('helper', second), undefined)
          assert.equal(await commit(first), 'applied')
          ledger(n, (n - 1) * q, q)
          assert.equal(await commit(second), n === 1 ? 'conflict' : 'applied')
          assert.equal(await commit(first), 'applied')
          ledger(n, 0, n * q)
          assert.deepEqual(counter.state(), { cash: 20 - n * q, items: 2 * n, stock: 8 - 2 * n })
          assert.deepEqual(counter.outputs, n === 1 ? [2] : [2, 2])
          assert.equal(host.intent('helper'), undefined)
          assert.deepEqual(host.order('helper', first), {
            id: reviews[i].execution,
            ref: first,
            status: 'applied',
            recordRevision: 2,
          })
          assert.equal(host.order('Bo', first), undefined)
          assert.equal(host.order('Ada', first)?.spent?.coin, q)
        },
      )
    }
test('P3-C · cancelling the winner never retries the loser. Only a fresh ID may use released funds', async (t) => {
  const { host, submit, commit, ledger, counter } = race(t)
  assert.equal(submit(0), 'accepted')
  assert.equal(submit(1), 'rejected')
  assert.equal(host.cancel('helper', 'A'), false)
  ledger(1, 6, 0)
  assert.ok(host.cancel('Ada', 'A'))
  assert.equal(await commit('A'), 'cancelled')
  assert.equal(submit(1), 'rejected')
  ledger(1, 0, 0)
  assert.equal(submit(1, 'B2'), 'accepted')
  assert.equal(await commit('B2'), 'applied')
  ledger(2, 0, 6)
  assert.deepEqual(counter.outputs, [2])
})
test('P3-C · cancellation before submission and grant withdrawal affect different plans', async (t) => {
  const { host, submit, commit, ledger, counter } = race(t)
  assert.ok(host.cancel('Ada', 'A'))
  assert.notEqual(submit(0), 'accepted')
  ledger(0, 0, 0)
  assert.equal(submit(1), 'accepted')
  assert.ok(host.revoke('Ada'))
  assert.equal(await commit('B'), 'denied')
  assert.equal(host.order('helper', 'B'), undefined)
  assert.equal(host.order('Ada', 'B')?.status, 'cancelled')
  assert.equal(host.review('Ada', 'B'), undefined)
  ledger(1, 0, 0)
  assert.deepEqual(counter.outputs, [])
})
test('P3-C · invalidation follows the successful edit, not a later commit or a stale patch', async (t) => {
  const { host, submit, commit, ledger, counter } = race(t, 2)
  submit(0)
  submit(1)
  assert.ok(!host.edit('Ada', { revision: 2, replace: { quantity: 1 } }).ok)
  assert.ok(!host.edit('Ada', { revision: 3, replace: { quantity: -1 } }).ok)
  ledger(2, 8, 0)
  assert.equal(await commit('A'), 'applied')
  ledger(2, 4, 4)
  assert.ok(host.edit('Ada', { revision: 3, replace: { quantity: 1 } }).ok)
  ledger(2, 0, 4)
  assert.equal(await commit('B'), 'rejected')
  assert.equal(host.order('Ada', 'A')?.intentRevision, 3)
  assert.equal(host.intent('Ada')?.revision, 4)
  assert.deepEqual(counter.outputs, [2])
  assert.ok(host.revoke('Ada'))
  ledger(2, 0, 4)
})
for (const change of ['reprice', 'stock', 'gift', 'expiry'] as const) {
  test('P3-C · recheck ' + change + ' between reservation and application', async (t) => {
    const { submit, commit, reprice, ledger, counter } = race(t)
    submit(0)
    if (change === 'reprice') reprice(4)
    if (change === 'stock') value(counter.host.send('emptyStock', 0, 'Counter'))
    if (change === 'gift') value(counter.host.send('gift', 4, 'Counter'))
    if (change === 'expiry') value(counter.host.advanceToTick(900000))
    assert.equal(await commit('A'), 'rejected')
    ledger(1, 0, 0)
    assert.deepEqual(counter.outputs, [])
  })
}
test('P3-C · a cheaper execution releases the difference and duplicate confirmation never charges again', async (t) => {
  const { submit, commit, reprice, ledger, counter } = race(t)
  submit(0)
  reprice(2)
  assert.equal(await commit('A'), 'applied')
  ledger(1, 0, 4)
  assert.equal(submit(1), 'accepted')
  ledger(2, 4, 4)
  assert.equal(await commit('B'), 'applied')
  ledger(2, 0, 8)
  assert.deepEqual(counter.outputs, [2, 2])
})
test('P3-C · reentrant writes are excluded, a thrown or unproved effect blocks later purchases', async (t) => {
  const { host, submit, commit, counter } = race(t, 2)
  submit(0)
  submit(1)
  const nested: unknown[] = []
  assert.equal(
    await host.commit('helper', 'A', async () => {
      nested.push(
        host.cancel('Ada', 'A'),
        await commit('B'),
        host.edit('Ada', { revision: 3, replace: { quantity: 1 } }).ok,
      )
      throw Error('uncertain')
    }),
    'unknown',
  )
  assert.deepEqual(nested, [false, 'conflict', false])
  assert.equal(await commit('B'), 'pending')
  assert.equal(host.cancel('Ada', 'A'), true)
  assert.equal(host.order('Ada', 'A')?.spent, null)
  assert.equal(host.read().reserved.coin, 8)
  assert.deepEqual(counter.outputs, [])
})
test('P3-C · policy and archive boundaries reject invalid resources and mismatched revisions', (t) => {
  const { policy, host, submit } = race(t)
  submit(0)
  const saved = host.read()
  const restore = (overrides: Partial<DelegationPolicy>) =>
    createDelegationHost({ ...policy, ...overrides }, saved)
  for (const override of [
    { rules: 'v2' },
    { generation: 5 },
    { lineage: 'other' },
    { expiresUs: 900001 },
  ])
    assert.throws(() => restore(override))
  for (const cost of [{}, { coin: 0.2 }, { mana: 1 }, { coin: -1 }]) {
    const attempt = createDelegationHost({
      ...policy,
      inspect: (s, i) => ({ ...policy.inspect(s, i), cost: cost as Record<string, number> }),
    })
    const r = attempt.review('Ada', 'A')!
    assert.ok(attempt.approve('Ada', r))
    assert.equal(attempt.submit('helper', 'R', r), 'rejected')
    assert.equal(attempt.read().requests, 0)
  }
  const single = createDelegationHost(shopGrant(inspectPurchase(race(t).counter)))
  assert.equal(single.edit('Ada', { revision: 3, replace: { quantity: 4 } }).ok, false)
  assert.equal(single.generations(), 1)
  const independent = race(t)
  const original = host.review('Ada', 'B')!
  assert.notEqual(original.execution, independent.reviews[1].execution)
  assert.equal(independent.host.submit('helper', 'B', original), 'conflict')
  assert.equal(independent.host.read().requests, 0)
  const tampered = structuredClone(saved)
  tampered.orders[0].review.selected.value = 1
  assert.throws(() => createDelegationHost(policy, tampered))
  assert.throws(() => createDelegationHost(policy, { ...saved, reserved: { coin: 0 } }))
})

test('P3-C · the same wire receipt cannot pay two orders and only the recovery owner can flag conflicting evidence', async (t) => {
  for (const fault of ['duplicate', 'contradiction']) {
    const { host, submit, commit, counter } = race(t, 2)
    submit(0)
    submit(1)
    assert.equal(await commit('A'), 'applied')
    const proof = host.read().orders[0].evidence!
    const wrong = { ...proof, cost: { coin: 1 } }
    assert.equal(host.resolve('helper', 'A', wrong), 'conflict')
    assert.deepEqual(host.read().disputed, [])
    if (fault === 'duplicate') {
      assert.equal(
        await host.commit('helper', 'B', () => ({ status: 'applied', evidence: proof })),
        'unknown',
      )
    } else {
      assert.equal(host.recover('A', wrong), 'conflict')
      assert.deepEqual(host.read().disputed, ['A'])
      assert.equal(await commit('B'), 'pending')
    }
    assert.deepEqual([host.read().spent.coin, host.read().reserved.coin, counter.outputs], [4, 4, [2]])
  }
})
