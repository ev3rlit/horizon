import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openLiveExample } from '../examples/interface-intent/live.js'
import { openHud } from '../examples/interface-intent/hud.js'
import { type Result } from '../packages/engine/src/result.js'
import expected from '../docs/features/interface-intent/p2-expected.json' with { type: 'json' }

function sample(t: TestContext, options: Parameters<typeof openLiveExample>[0] = {}) {
  const game = openLiveExample(options)
  t.after(game.close)
  const {
    host,
    ids: { shop: id },
  } = game
  const a = host.attach('Ada'),
    helper = host.attach('helper')
  const read = { op: 'read', id, ref: 'R1' }
  const resolve = { ...read, op: 'resolve' }
  const approve = () => game.approve()
  return {
    game,
    a,
    helper,
    read,
    resolve,
    approve,
    id,
    record: () => a.connection.call(read),
    confirm: () => helper.connection.call(resolve),
  }
}
function value(r: Result<unknown>) {
  assert.ok(r.ok, JSON.stringify(r))
  return r.value as Record<string, unknown>
}
function stale(reply: Result<unknown>) {
  assert.equal(reply.ok, false)
  assert.equal(reply.error.code, 'interface.stale')
}

test('P2-A · receipt confirmation is an explicit one-time transition on the original revision', (t) => {
  const { game, id, a, helper, read, resolve, approve, record, confirm } = sample(t, { loseReply: true })
  approve()
  assert.equal(value(record()).status, 'accepted')
  assert.equal(value(confirm()).status, 'accepted')
  assert.deepEqual(game.shop.counter.outputs, [])
  game.execute()
  const late = a.prepare(read)
  const pending = { ...expected.results.pending, id }
  assert.deepEqual(value(record()), pending)
  assert.deepEqual(a.connection.call(resolve), expected.denied)
  assert.deepEqual(helper.connection.call({ op: 'read', id }), expected.denied)
  assert.deepEqual(game.host.attach('helper', true).connection.call(resolve), expected.denied)
  assert.deepEqual(value(game.host.attach('Ada', true).connection.call(read)), pending)
  assert.equal(game.order.report().ledger.reserved.coin, 8)
  assert.equal(game.order.submit('helper', 'R2').status, 'conflict')
  assert.equal(game.order.submit('helper', 'R1', { ...game.order.current, value: 1 }).status, 'conflict')
  game.order.current.revision = 4
  game.shop.counter.reconnect()
  for (let i = 0; i < 2; i++) assert.deepEqual(value(confirm()), { ...expected.results.helper, id })
  stale(late())
  assert.deepEqual(value(record()), { ...expected.results.applied, id, recordRevision: 3 })
  assert.deepEqual(game.shop.counter.outputs, [2])
  game.order.current.delegate = 'Bo'
  assert.deepEqual(confirm(), expected.denied)
  assert.deepEqual(helper.connection.call(read), expected.denied)
  assert.deepEqual(value(helper.connection.call({ op: 'list' })), [])
})
test('P2-A · preserve application on delivery failure and hold unknown spending after history eviction', (t) => {
  const failed = sample(t, { failDelivery: true })
  failed.approve()
  failed.game.execute()
  assert.deepEqual(value(failed.record()), {
    ...expected.results.applied,
    id: failed.id,
    delivery: 'failed',
  })
  const { game, id, approve, confirm, record } = sample(t, { loseReply: true })
  approve()
  game.execute()
  game.shop.change('emptyStock', 0)
  game.shop.counter.poll(0)
  const other = game.shop.viewer('Ada')
  for (let i = 0; i < 64; i++) assert(other.client.buy('lost-' + i, 1))
  other.close()
  assert.deepEqual(value(confirm()), { id, ref: 'R1', recordRevision: 3, status: 'unknown' })
  const pending = expected.results.pending
  assert.deepEqual(value(record()), {
    ...pending,
    id,
    recordRevision: 3,
    status: 'unknown',
    evaluation: { ...pending.evaluation, cost: 'unknown', verdict: 'unknown' },
  })
  assert.equal(game.order.approval.cancel('Ada'), false)
  assert.equal(value(confirm()).status, 'unknown')
  assert.deepEqual(game.shop.counter.outputs, [2])
})
test('P2-A · an empty shelf is distinct from the goal at the deadline or after a gift', (t) => {
  for (const gift of [true, false]) {
    const { game, a, read, approve, record, id } = sample(t)
    approve()
    game.shop.change('emptyStock', 0)
    game.execute()
    const initial = value(record())
    assert.equal(initial.code, 'network.actionRejected')
    assert.equal(initial.recordRevision, 2)
    const delayed = a.prepare(read)
    if (gift) game.shop.change('gift', 2)
    else {
      game.shop.counter.poll(1_000_000)
      game.seal()
    }
    stale(delayed())
    const result = value(record())
    assert.equal(result.status, 'rejected')
    assert.equal(result.recordRevision, 3)
    const goal = gift ? 'met' : 'missed'
    assert.deepEqual(result.evaluation, { goal, orders: 'met', cost: 'met', verdict: goal })
    assert.deepEqual(game.shop.counter.outputs, [])
    game.host.setPolicy('Ada', {
      [id]: { revision: 2, fields: [], actions: [], orders: 'detail', errors: [] },
    })
    assert.equal('code' in value(record()), false)
  }
})
test('P2-B · cancellation, expiry and pre-commit withdrawal all prevent payment', (t) => {
  for (const mode of ['cancel', 'expire', 'withdraw']) {
    const { game, approve } = sample(t)
    approve()
    if (mode === 'cancel') game.order.approval.cancel('Ada')
    if (mode === 'expire') game.shop.counter.poll(900_000)
    if (mode === 'withdraw') game.limit('Ada', 1)
    game.execute()
    assert.equal(game.order.approval.read().reserved.coin, 0)
    assert.equal(game.order.approval.read().spent.coin, 0)
    assert.deepEqual(game.shop.counter.state(), { stock: 8, cash: 20, items: 0 })
    assert.deepEqual(game.shop.counter.outputs, [])
  }
})
test('P2-B · publisher invalidates all readers before any callback, even with an unchanged policy number', (t) => {
  const { game, a, id, approve, read } = sample(t)
  const b = game.host.attach('Ada')
  approve()
  game.execute()
  const hud = openHud(b.connection)
  t.after(hud.close)
  const first = value(a.connection.call({ op: 'read', id }))
  const delayed = b.prepare(read)
  let reply: Result<unknown> | undefined
  a.connection.onInvalidate(() => {
    reply = delayed()
  })
  hud.list()
  hud.read(id)
  assert.match(hud.frame().text, /잔액/)
  game.limit('Ada', 0)
  assert.ok(reply)
  stale(reply)
  assert.doesNotMatch(JSON.stringify(hud.frame()), /잔액|cash|12|buy|R1/)
  assert.deepEqual(b.connection.call(read), expected.denied)
  assert.deepEqual(value(hud.read(id)).values, { stock: 6 })
  game.restore(1)
  stale(
    b.connection.call({ op: 'run', action: 'buy', id, inputId: 'in-new', value: 1, basis: first.basis }),
  )
  assert.deepEqual(game.shop.counter.outputs, [2])
})
test('P2-C · lost alert acknowledgement retries a key without replaying its devices', (t) => {
  const { game, a } = sample(t)
  const delivery: string[] = []
  const hud = openHud(a.connection, {
    deliver: ({ key, channel, fontSize, text }) => {
      delivery.push([key, channel, fontSize, text].join('/'))
      return true
    },
  })
  t.after(hud.close)
  hud.list()
  hud.read(game.ids.scout)
  const { alerts } = game
  alerts.bind(hud.receive)
  assert.equal(alerts.ring(true).ok, false)
  hud.configure({ language: 'en', muted: true, reducedMotion: true, fontSize: 24 })
  assert.ok(alerts.retry('Alerts.1.0').ok)
  assert.ok(alerts.ring().ok)
  assert.deepEqual(alerts.attempts, ['Alerts.1.0', 'Alerts.1.0', 'Alerts.2.0'])
  assert.deepEqual(value(hud.read(game.ids.scout, { events: true })), expected.events)
  assert.deepEqual(delivery, [
    'Alerts.1.0/caption/16/위험',
    'Alerts.1.0/sound/16/위험',
    'Alerts.1.0/flash/16/위험',
    'Alerts.2.0/caption/24/Danger',
    'Alerts.2.0/speech/24/Danger',
  ])
  assert.equal(game.scout.receipts.length, 0)
  a.authenticate('Bo')
  assert.equal(hud.receive('Alerts.2.0'), false)
  assert.equal(delivery.length, 5)
})
test('P2-D · recheck hidden price, constrain integer arguments and never borrow a preceding receipt', (t) => {
  const { game, a, id } = sample(t)
  const { call } = a.connection
  const view = () => value(call({ op: 'read', id }))
  const buy = { op: 'run', action: 'buy', inputId: 'in-B1', value: 1, id, basis: view().basis }
  game.shop.change('reprice', 21)
  stale(call(buy))
  buy.basis = view().basis
  for (const value of [0, 1.5, 4]) {
    const r = call({ ...buy, value })
    assert.equal(r.ok, false)
    assert.equal(r.error.code, 'interface.argument')
  }
  assert.deepEqual(value(call(buy)), { ...expected.results.insufficient, id })
  const scout = game.ids.scout
  assert(game.scout.port.invoke('in-X', 'potion', 1))
  const v = value(call({ op: 'read', id: scout }))
  const r = call({ ...buy, id: scout, basis: v.basis, action: 'spell', inputId: 'in-X' })
  assert.notEqual(value(r).status, 'applied')
  assert.equal(game.scout.port.observe().values.mana, 1)
})
