import assert from 'node:assert/strict'
import test from 'node:test'
import { compileNetwork, type Receipt } from '../packages/engine/src/network/index.js'
import { compileInterface, type InterfaceSnapshot } from 'everlight-engine/interface'
import {
  demoShop,
  judgePurchase,
  openShop,
  probeShop,
  shopInterface,
} from '../examples/interface-intent/shop'
import {
  directShop,
  shopDocument,
  shopPlan,
  value,
  type ShopOptions,
} from '../examples/interface-intent/shop-network'

const spent = { stock: 6, cash: 12, items: 2 }
const fresh = { stock: 8, cash: 20, items: 0 }
const helper = 'helper'

test('P0-A · the same linked shop declaration round-trips, local state, costs and outputs never cross runs', (t) => {
  assert.deepEqual(compileNetwork(JSON.parse(JSON.stringify(shopDocument))).ir, shopPlan.ir)
  const linked = compileInterface(JSON.parse(JSON.stringify(shopInterface)))
  assert.deepEqual(linked.definition, shopInterface)
  assert.deepEqual(linked.definition.goal.fields, ['items'])
  const left = openShop({ session: 'Left' }),
    right = openShop({ session: 'Right' })
  t.after(left.close)
  t.after(right.close)
  const a = left.viewer('Ada'),
    b = right.viewer('Ada')
  t.after(a.close)
  t.after(b.close)
  assert.equal(a.client.buy('key', 2), true)
  assert.equal(a.client.buy('key', 2), false)
  assert.deepEqual(a.client.observe().values, spent)
  assert.deepEqual(b.client.observe().values, fresh)
  assert.deepEqual(right.counter.outputs, [])
  assert.equal(b.client.buy('key', 2), true)
  assert.deepEqual(b.client.observe().values, spent)
  assert.deepEqual(left.counter.outputs, [2])
})

test('P0-D · role changes invalidate private fields, delayed frames, writes and old subscriptions', (t) => {
  const shop = openShop()
  const a = shop.viewer('Ada'),
    b = shop.viewer('Bo')
  t.after(a.close)
  t.after(b.close)
  t.after(shop.close)
  const first: InterfaceSnapshot[] = [],
    second: InterfaceSnapshot[] = []
  const stopA = a.client.subscribe((s) => first.push(s))
  const stopB = b.client.subscribe((s) => second.push(s))
  const owner = first[0]
  assert.deepEqual(owner.values, fresh)
  assert.deepEqual([owner.actions.buy.min, owner.actions.buy.max], [1, 3])
  assert.equal(owner.condition, false)
  assert.doesNotMatch(JSON.stringify(owner), /unitPrice|purchaseItem|internal|supplied|insufficient/)
  const hidden = (view: InterfaceSnapshot) => {
    assert.deepEqual(view.values, { stock: 8 })
    assert.equal(view.condition, null)
    assert.deepEqual(view.actions, {})
    assert.doesNotMatch(JSON.stringify(view), /cash|unitPrice|items|buy|internal|Ada/)
  }
  hidden(second[0])
  assert.equal(b.client.buy('spectator', 2), false)
  const late = a.frame()
  a.authenticate('Bo')
  hidden(first.at(-1)!)
  b.authenticate('Ada')
  assert.deepEqual(second.at(-1)!.values, fresh)
  assert.equal(late(), false)
  hidden(a.client.observe())
  assert.equal(a.client.buy('oldGrant', 2), false)
  a.authenticate('Ada')
  assert.equal(late(), false)
  assert.equal(a.frame()(), true)
  stopA()
  stopB()
  const counts = [first.length, second.length]
  assert.deepEqual(shop.counter.outputs, [])
  assert.equal(b.client.buy('live', 2), true)
  assert.deepEqual([first.length, second.length], counts)
})

function request(options: ShopOptions = {}) {
  const shop = openShop(options)
  const order = shop.propose()
  assert.equal(order.approval.approve('Ada'), true)
  assert.equal(order.submit(helper, 'R1').status, 'accepted')
  return { shop, order, counter: shop.counter }
}

test('P1-F · a viewer distinguishes intake, application and delivery without disclosing a prior result', (t) => {
  for (const [path, status, delivery] of [
    ['empty', 'rejected', 'none'],
    ['normal', 'applied', 'delivered'],
    ['notification', 'applied', 'failed'],
    ['lost', 'unknown', 'unconfirmed'],
  ] as const) {
    const shop = openShop({ failDelivery: path === 'notification', loseReply: path === 'lost' })
    t.after(shop.close)
    if (path === 'empty') shop.change('emptyStock', 0)
    const viewer = shop.viewer('Ada')
    assert.deepEqual(viewer.client.buyResult('button', 2), { accepted: true, status, delivery })
    assert.deepEqual(viewer.client.buyResult('button', 2), { accepted: false })
    viewer.authenticate('Bo')
    assert.deepEqual(viewer.client.buyResult('other', 2), { accepted: false })
    assert.deepEqual(shop.counter.state(), path === 'empty' ? { ...fresh, stock: 0 } : spent)
    assert.deepEqual(shop.counter.outputs, path === 'empty' ? [] : [2])
  }
})

test('P1-H · a report consumer cannot rewrite the retained effects of the approved order', (t) => {
  const { shop, order } = request()
  t.after(shop.close)
  order.execute(helper, 'R1')
  const first = order.report()
  assert.ok(first.result)
  first.result.effects['cash.debit'] = 0
  assert.equal(order.report().result?.effects['cash.debit'], 8)
})

test('P1-I · invalid spending and request counts cannot pass as evidence within budget', () => {
  const samples = [{ commit: 0, timeUs: 0, condition: true }]
  for (const amount of [-1, 0.5, Infinity, NaN]) {
    assert.throws(() => judgePurchase(samples, amount, 8), /shop.requests/)
    assert.throws(() => judgePurchase(samples, 1, amount), /shop.coin/)
  }
})

test('P1-E · screen approval, helper handoff and confirmation retain the authoritative verdict during 20 Hz lag', (t) => {
  const direct = directShop()
  const run = demoShop()
  assert.deepEqual(run.state, spent)
  assert.deepEqual(run.initial.observation.values, spent)
  assert.deepEqual(run.initial.receipt, direct.receipt)
  assert.deepEqual(run.initial.request, {
    id: 'R1',
    caller: helper,
    step: 'S1',
    revision: 3,
    plan: 'P2',
  })
  assert.equal(run.initial.result?.commit, run.initial.observation.commit)
  assert.equal(run.initial.result?.atUs, 0)
  assert.deepEqual(run.initial.evidence, [
    { commit: 0, timeUs: 0, condition: false },
    { commit: 1, timeUs: 0, condition: true },
  ])
  assert.equal(run.initial.evaluation.verdict, 'met')
  assert.deepEqual(run.delayed, { timeUs: 20_000, sampleUs: 0, items: 0, cash: 12 })
  assert.deepEqual(run.fresh, { timeUs: 50_000, sampleUs: 50_000, items: 2, cash: 12 })
  assert.deepEqual([run.delayed, run.fresh], direct.frames)
  assert.equal(run.confirmed, 'applied')
  assert.deepEqual(run.outputs, [2])
  const probe = probeShop()
  t.after(probe.close)
  const before = probe.stats()
  assert.deepEqual([before.evaluatedCommit, before.commitEvaluations, before.records], [1, 1, 2])
  for (let i = 0; i < 8; i++) {
    const read = probe.read()
    assert.equal(read.evaluation.verdict, 'met')
    assert.equal(read.ledger.requests, 1)
    assert.equal(read.ledger.spent.coin, 8)
  }
  assert.deepEqual(probe.stats(), before)
  assert.equal(probe.stats().inputs, 1)
})

test('P1-E · repeated owner reports stay authoritative across stale and current replica frames', (t) => {
  const { shop, order, counter } = request()
  t.after(shop.close)
  assert.equal(order.execute(helper, 'R1')?.status, 'applied')
  const original = order.report()
  assert.deepEqual(original.observation.values, spent)
  for (const [timeUs, items] of [
    [20_000, 0],
    [50_000, 2],
  ]) {
    const frame = counter.poll(timeUs)
    assert.equal(frame.items, items)
    assert.equal(order.confirm(helper, 'R1'), 'applied')
    const current = order.report()
    const first = order.stats()
    assert.equal(current.observation.timeUs, timeUs)
    assert.deepEqual(current.observation.values, spent)
    assert.deepEqual(current.evidence, original.evidence)
    assert.equal(current.evaluation.verdict, 'met')
    assert.deepEqual(current.ledger, original.ledger)
    for (let i = 0; i < 8; i++) assert.deepEqual(order.report(), current)
    assert.deepEqual(order.stats(), first)
  }
  assert.deepEqual(counter.outputs, [2])
  assert.deepEqual(counter.state(), spent)
})

test('P1-E/G · unrelated callers cannot approve, execute, observe confirmations or reuse the UI request', (t) => {
  const shop = openShop()
  t.after(shop.close)
  const order = shop.propose()
  assert.equal(order.approval.approve(helper), false)
  assert.equal(order.submit(helper, 'R1').status, 'conflict')
  assert.equal(order.approval.approve('Ada'), true)
  assert.equal(order.submit('Bo', 'R1').status, 'conflict')
  assert.equal(order.submit(helper, 'R1').status, 'accepted')
  assert.equal(order.execute('Bo', 'R1'), undefined)
  assert.equal(order.execute(helper, 'other')?.status, 'conflict')
  assert.deepEqual(shop.counter.state(), fresh)
  assert.equal(order.execute(helper, 'R1')?.status, 'applied')
  shop.counter.poll(20_000)
  assert.equal(order.confirm('Bo', 'R1'), undefined)
  assert.equal(order.confirm(helper, 'other'), undefined)
  assert.equal(order.confirm(helper, 'R1'), 'applied')
  assert.equal(order.report().evaluation.verdict, 'met')
  assert.equal(shop.propose().submit(helper, 'R2').status, 'conflict')
  assert.deepEqual(shop.counter.outputs, [2])
})

for (const path of ['normal', 'empty', 'notification', 'lost'] as const) {
  test(
    'P1-F · ' +
      path +
      ' preserves the original write, receipt and gross spending across retry and reconnect',
    (t) => {
      const { shop, order, counter } = request({
        failDelivery: path === 'notification',
        loseReply: path === 'lost',
      })
      t.after(shop.close)
      if (path === 'empty') shop.change('emptyStock', 0)
      order.execute(helper, 'R1')
      const epoch = counter.epoch
      const first = order.report()
      const applied = path !== 'empty'
      const expected = applied ? 'applied' : 'rejected'
      assert.equal(first.ledger.status, path === 'lost' ? 'unknown' : expected)
      assert.equal(first.ledger.requests, 1)
      assert.equal(
        first.delivery,
        path === 'lost'
          ? 'unconfirmed'
          : path === 'notification'
            ? 'failed'
            : applied
              ? 'delivered'
              : 'none',
      )
      if (path === 'lost') {
        assert.equal(first.ledger.reserved.coin, 8)
        assert.equal(first.receipt, undefined)
        assert.equal(first.evaluation.goal, 'met')
        assert.equal(first.evaluation.verdict, 'pending')
        assert.equal(order.submit(helper, 'R2').status, 'conflict')
      }
      const retry: Receipt = value(order.retry())
      if (first.receipt) assert.deepEqual(retry, first.receipt)
      if (!retry.result.ok) {
        assert.equal(retry.result.error.context.committed, applied)
        assert.doesNotMatch(JSON.stringify(retry.result), /internal|inventory|price|alert/)
      }
      const conflict = order.retry(1)
      assert.equal(!conflict.ok && conflict.error.code, 'network.conflict')
      assert.equal(order.submit(helper, 'R1', { ...order.current, value: 1 }).status, 'conflict')
      counter.reconnect()
      assert.notEqual(epoch, counter.epoch)
      assert.equal(order.confirm(helper, 'R1'), expected)
      assert.equal(order.confirm(helper, 'R1'), expected)
      const final = order.report()
      assert.deepEqual(final.receipt, retry)
      assert.equal(final.ledger.spent.coin, applied ? 8 : 0)
      assert.equal(final.ledger.reserved.coin, 0)
      assert.deepEqual(final.result?.effects, {
        'cash.debit': applied ? 8 : 0,
        'items.add': applied ? 2 : 0,
        'stock.remove': applied ? 2 : 0,
        'supplied.emit': Number(applied),
      })
      assert.deepEqual(counter.state(), applied ? spent : { ...fresh, stock: 0 })
      assert.deepEqual(counter.outputs, applied ? [2] : [])
      if (!applied) {
        assert.equal(final.evaluation.verdict, 'pending')
        assert.throws(order.seal, /still open/)
        counter.poll(1_000_000)
        order.seal()
        assert.equal(order.report().evaluation.verdict, 'missed')
      }
    },
  )
}

test('P1-F/G · eviction of an unconfirmed receipt holds the original 8 coins even after 64 later rejections', (t) => {
  const { shop, order, counter } = request({ loseReply: true })
  t.after(shop.close)
  order.execute(helper, 'R1')
  shop.change('emptyStock', 0)
  counter.poll(0)
  const viewer = shop.viewer('Ada')
  for (let i = 0; i < 64; i++) assert.equal(viewer.client.buy('attempt-' + i, 1), true)
  viewer.close()
  assert.equal(order.confirm(helper, 'R1'), 'network.expired')
  assert.equal(order.submit(helper, 'R2').status, 'conflict')
  order.execute(helper, 'R1')
  assert.equal(order.approval.cancel('Ada'), false)
  const report = order.report()
  assert.equal(report.evaluation.goal, 'met')
  assert.equal(report.evaluation.verdict, 'unknown')
  assert.equal(report.ledger.reserved.coin, 8)
  assert.equal(report.ledger.requests, 1)
  assert.equal(counter.state().cash, 12)
  assert.deepEqual(counter.outputs, [2])
})

test('P1-G/H · 48 interleavings bind real orders and actual claims to revision 3, with at most one network write', async () => {
  type Fixture = ReturnType<typeof request>
  const changes: Record<string, (f: Fixture) => void> = {
    cancel: ({ order }) => order.approval.cancel('Ada'),
    revoke: ({ order }) => order.approval.revoke('Ada'),
    expire: ({ counter }) => counter.poll(900_000),
    price: ({ shop }) => shop.change('reprice', 5),
    gift: ({ shop }) => shop.change('gift', 2),
    revision: ({ order }) => order.current.revision++,
    generation: ({ order }) => order.current.generation++,
    plan: ({ order }) => order.current.planRevision++,
    decrease: ({ order }) => (order.current.value = 1),
    delegate: ({ order }) => (order.current.delegate = 'another'),
    target: ({ order }) => (order.current.target = 'other'),
    effects: ({ order }) => (order.current.effects = [...order.current.effects, 'extra']),
  }
  let checked = 0
  for (const [name, change] of Object.entries(changes)) {
    for (const [first, second] of [
      ['R1', 'R2'],
      ['R2', 'R1'],
    ]) {
      for (const after of [false, true]) {
        const shop = openShop()
        try {
          const order = shop.propose(),
            counter = shop.counter
          order.approval.approve('Ada')
          if (after) {
            order.submit(helper, first)
            order.execute(helper, first)
            change({ shop, order, counter })
            assert.equal(order.submit(helper, second).status, 'conflict')
          } else {
            const results = await Promise.all(
              [first, second].map((id) => Promise.resolve().then(() => order.submit(helper, id))),
            )
            assert.deepEqual(
              results.map((r) => r.status),
              ['accepted', 'conflict'],
            )
            assert.equal(order.report().ledger.reserved.coin, 8)
            change({ shop, order, counter })
          }
          order.execute(helper, first)
          order.execute(helper, second)
          const { ledger } = order.report()
          const applied = Number(after)
          assert.deepEqual(
            [ledger.request, ledger.revision, ledger.requests, ledger.reserved.coin, ledger.spent.coin],
            [first, 3, 1, 0, 8 * applied],
            name,
          )
          assert.deepEqual(
            counter.state(),
            {
              stock: 8 - 2 * applied,
              cash: 20 - 8 * applied,
              items: 2 * applied + (name === 'gift' ? 2 : 0),
            },
            name,
          )
          assert.equal(counter.outputs.length, applied, name)
          checked++
        } finally {
          shop.close()
        }
      }
    }
  }
  assert.equal(checked, 48)
})

test('P1-H · late confirmation settles the one original revision after editing without recharging it', (t) => {
  const { shop, order } = request({ loseReply: true })
  t.after(shop.close)
  order.execute(helper, 'R1')
  order.current.revision++
  assert.equal(order.confirm(helper, 'R1'), 'applied')
  assert.equal(order.confirm(helper, 'R1'), 'applied')
  const { ledger, request: source } = order.report()
  assert.deepEqual([ledger.revision, source?.revision, ledger.spent.coin, ledger.requests], [3, 3, 8, 1])
  assert.equal(order.submit(helper, 'R2').status, 'conflict')
})

test('P1-I · reach can succeed with excessive, pending or missing expense evidence; no purchase if initially met', (t) => {
  const shop = openShop(),
    initial = openShop({ initialItems: 2 })
  t.after(shop.close)
  t.after(initial.close)
  const owner = shop.viewer('Ada')
  t.after(owner.close)
  const samples: InterfaceSnapshot[] = []
  const stop = owner.client.subscribe((s) => samples.push(s))
  const start = shop.counter.state().cash
  for (const id of ['one', 'two']) assert.equal(owner.client.buy(id, 2), true)
  stop()
  const coin = start - shop.counter.state().cash
  assert.deepEqual([shop.counter.state().items, coin, shop.counter.outputs.length], [4, 16, 2])
  assert.deepEqual(judgePurchase(samples, 2, coin), {
    goal: 'met',
    orders: 'missed',
    cost: 'missed',
    verdict: 'missed',
  })
  assert.equal(judgePurchase(samples.slice(0, 2), 1, 'awaiting').verdict, 'pending')
  assert.equal(judgePurchase(samples.slice(0, 2), 1, 'lost').verdict, 'unknown')
  const satisfied = initial.propose()
  satisfied.approval.approve('Ada')
  assert.equal(satisfied.submit(helper, 'R1').status, 'rejected')
  assert.equal(satisfied.report().evaluation.verdict, 'met')
  assert.equal(satisfied.report().ledger.requests, 0)
  assert.deepEqual(initial.counter.outputs, [])
  assert.equal(initial.counter.state().cash, 20)
})

test('P1-E/I · free items still produce evidence even if one presentation crashes', (t) => {
  const shop = openShop()
  t.after(shop.close)
  assert.throws(() => shop.change('reprice', -1), /shop.amount/)
  shop.change('reprice', 0)
  const viewer = shop.viewer('Ada')
  t.after(viewer.close)
  const stop = viewer.client.subscribe((s) => {
    if (s.values.items === 2) throw new Error('display failed')
  })
  t.after(stop)
  const order = shop.propose()
  order.approval.approve('Ada')
  assert.equal(order.submit(helper, 'R1').status, 'accepted')
  assert.equal(order.execute(helper, 'R1')?.status, 'applied')
  const { observation, evaluation, ledger } = order.report()
  assert.equal(observation.condition, true)
  assert.equal(evaluation.verdict, 'met')
  assert.equal(ledger.spent.coin, 0)
  assert.deepEqual(shop.counter.outputs, [2])
})
