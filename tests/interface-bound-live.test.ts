import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { judgeGoal, type InterfaceReply, type PublicTarget } from 'everlight-engine/interface'
import { openExample } from '../examples/interface-intent/live.js'
import { attachTools, openTools } from '../examples/interface-intent/transport.js'
import { mountInterfaceHud } from '../examples/interface-intent/hud.js'

type Game = ReturnType<typeof openExample>
function player(t: TestContext, game: Game, subject: 'Ada' | 'Bo' | 'helper', readOnly = false) {
  const client = game.connect(subject, !readOnly)
  const tools = attachTools(client)
  const hud = mountInterfaceHud(client)
  t.after(async () => {
    hud.close()
    client.close()
    await tools.close()
  })
  async function cli(...args: string[]) {
    const r = await tools.cli(args)
    assert.equal(r.code, 0, JSON.stringify(r.json.error))
    return r.json.value
  }
  async function mcp(name: string, args: Record<string, unknown>) {
    const { result } = await tools.call('everlight.' + name, args)
    assert.ok(result?.structuredContent?.ok, JSON.stringify(result?.structuredContent))
    assert.deepEqual(JSON.parse(result.content![0].text), result.structuredContent)
    return result.structuredContent.value
  }
  return { client, tools, hud, cli, mcp }
}

test('P2-A · three real adapters read the same lost reply before and after one delegated settlement', async (t) => {
  const game = openExample({ loseReply: true, failDelivery: true })
  t.after(game.close)
  const { hud, cli, mcp, tools } = player(t, game, 'Ada', true)
  const denied = player(t, game, 'helper', true)
  const delegate = player(t, game, 'helper')
  const initial = hud.read('counter')
  assert.deepEqual(await cli('get', 'interface', 'counter'), initial)
  assert.deepEqual(await mcp('get_interface', { id: 'counter' }), initial)
  assert.equal(initial.view.condition, false)
  assert.equal(initial.canSubmit, false)
  assert.equal('basis' in initial, false)
  const ref = game.delegate()
  const current = hud.read('counter')
  assert.deepEqual(current.requests, [ref])
  assert.deepEqual(current.view.source, {
    run: 'Shop',
    generation: 4,
    target: 'Counter',
    clock: 'shop',
    commit: 1,
    timeUs: 0,
    subject: 'Ada',
    revision: 0,
  })
  assert.deepEqual(current.view.fields, {
    stock: { value: 6, meaning: 'available', unit: 'item' },
    cash: { value: 12, meaning: 'balance', unit: 'coin' },
    items: { value: 2, meaning: 'owned', unit: 'item' },
  })
  assert.deepEqual(current.view.actions.buy, {
    value: { type: 'integer', min: 1, max: 3, unit: 'item' },
    effects: ['debit', 'transfer'],
    availability: 'unknown',
  })
  assert.equal(current.view.condition, true)
  assert.equal(current.view.goal?.version, 1)
  assert.deepEqual(current.view.goal?.test, { field: 'items', unit: 'item', atLeast: 2 })
  assert.deepEqual(await cli('get', 'interface', 'counter', '--request-id', 'R1'), current)
  assert.deepEqual(await mcp('get_interface', { id: 'counter' }), current)
  const pending = hud.receipt(ref)
  assert.deepEqual(pending, {
    ref,
    id: 'counter',
    action: 'buy',
    value: 2,
    unit: 'item',
    resultRevision: 0,
    accepted: true,
    status: 'unknown',
    delivery: 'unconfirmed',
  })
  assert.deepEqual(await cli('get', 'interface-request', ref), pending)
  assert.deepEqual(await mcp('get_interface_request', { ref }), pending)
  assert.equal(
    (await tools.cli(['confirm', 'interface-request', ref])).json.error.code,
    'permission.denied',
  )
  assert.equal(
    (await denied.tools.call('everlight.confirm_interface_request', { ref })).error?.code,
    -32602,
  )
  assert.deepEqual(await denied.cli('get', 'interface-request', ref), { ref, status: 'unknown' })
  const ledger = () => game.shop.propose().approval.read()
  assert.deepEqual([ledger().reserved.coin, ledger().spent.coin, game.stats().confirmations], [8, 0, 0])
  const brief = { ref, status: 'applied' }
  assert.deepEqual(await delegate.mcp('confirm_interface_request', { ref }), brief)
  assert.deepEqual(await delegate.cli('confirm', 'interface-request', ref), brief)
  assert.deepEqual([ledger().reserved.coin, ledger().spent.coin, game.stats().confirmations], [0, 8, 1])
  const applied = {
    ...pending,
    resultRevision: 1,
    status: 'applied',
    delivery: 'failed',
    effectAt: { commit: 1, timeUs: 0 },
  }
  assert.deepEqual(await cli('get', 'interface-request', ref), applied)
  assert.deepEqual(await mcp('get_interface_request', { ref }), applied)
  assert.deepEqual(hud.receipt(ref), applied)
  assert.match(hud.screen.item('receipt')!.text!, /적용.*알림 실패/)
  assert.strictEqual(hud.read('counter').view, current.view)
  assert.deepEqual(game.shop.counter.outputs, [2])
  assert.equal(game.shop.counter.poll(20000).items, 0)
  assert.equal((await cli('get', 'interface', 'counter')).view.fields.items.value, 2)
  assert.equal(game.shop.counter.poll(50000).items, 2)
  assert.deepEqual(game.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
})

test('P2-A/C · repeated CLI and structured inputs share a receipt across media, new direct order spends once', async (t) => {
  const game = openExample()
  t.after(game.close)
  const { hud, cli, mcp, tools } = player(t, game, 'Ada')
  const ref = game.delegate()
  assert.equal(hud.receipt(ref).delivery, 'delivered')
  const basis = (await cli('get', 'interface', 'counter')).basis
  const command = { id: 'counter', value: 2, inputId: 'in-new', action: 'buy', basis }
  const order = await cli(
    'run',
    'interface',
    'counter',
    '--action',
    'buy',
    '--value',
    '2',
    '--input-id',
    'in-new',
    '--basis',
    basis,
  )
  assert.notEqual(order.ref, ref)
  assert.equal(order.status, 'applied')
  assert.deepEqual(await mcp('run_interface', command), order)
  const conflict = await tools.call('everlight.run_interface', { ...command, value: 1 })
  assert.deepEqual(conflict.result?.structuredContent, {
    ok: false,
    error: { code: 'interface.conflict' },
  })
  assert.deepEqual(game.shop.counter.outputs, [2, 2])
  assert.deepEqual(game.shop.counter.state(), { stock: 4, cash: 4, items: 4 })
  assert.equal(game.shop.propose().approval.read().requests, 1)
  const before = hud.read('scout')
  assert.deepEqual(await mcp('get_interface', { id: 'scout' }), before)
  assert.deepEqual(await cli('get', 'interface', 'scout'), before)
  assert.ok(hud.screen.key('Tab') && hud.screen.key('Enter'))
  const input = hud.lastInput()!
  const { op, ...args } = input
  assert.equal(op, 'run')
  const replay = await mcp('run_interface', args)
  const after = hud.read('scout')
  assert.deepEqual(replay, hud.receipt(after.requests[0]))
  assert.equal(after.view.fields.hp.value, 80)
  assert.equal(game.scout.receipts.length, 1)
  game.scout.change(-10, 1)
  const at = hud.read('scout')
  assert.equal(at.view.fields.hp.value, 70)
  assert.equal(at.view.condition, false)
  assert.equal(at.view.source.timeUs, 1_000_000)
  assert.deepEqual(await cli('get', 'interface', 'scout'), at)
  assert.deepEqual(await mcp('get_interface', { id: 'scout' }), at)
  const samples = [before, after, at].map(({ view }) => ({ ...view.source, condition: view.condition }))
  assert.equal(judgeGoal('reach', samples, 1_000_000, true), 'met')
  assert.equal(judgeGoal('at', samples, 1_000_000, true), 'missed')
  game.alert()
  const one = hud.events()
  game.alert()
  const page = hud.events(one.next)
  assert.deepEqual(game.alertCalls, ['Alerts.1.0', 'Alerts.2.0', 'Alerts.1.0'])
  assert.deepEqual(await cli('get', 'interface-event', 'scout', '--after', one.next), page)
  assert.deepEqual(await mcp('get_interface_event', { id: 'scout', after: one.next }), page)
  assert.equal(page.events[0].key, 'Alerts.2.0')
  assert.equal(hud.events().events.length, 2)
})

function error(r: InterfaceReply, code: string) {
  assert.deepEqual(r, { ok: false, error: { code } })
}

test('P2-A · expiration cannot release the original reservation or be retried as a fresh purchase', (t) => {
  const game = openExample({ loseReply: true })
  t.after(game.close)
  const ref = game.delegate()
  const helper = game.connect('helper', true)
  const hud = mountInterfaceHud(game.connect('Ada', false))
  t.after(hud.close)
  const first = hud.receipt(ref)
  game.shop.change('emptyStock', 0)
  game.shop.counter.poll(0)
  const other = game.shop.viewer('Ada')
  for (let i = 0; i < 64; i++) assert.ok(other.client.buy('attempt-' + i, 1))
  other.close()
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(helper.call({ op: 'confirm', ref }), {
      ok: true,
      value: { ref, status: 'unknown' },
    })
    assert.deepEqual(hud.receipt(ref), { ...first, resultRevision: 1, expired: true })
  }
  assert.equal(game.stats().confirmations, 1)
  assert.equal(game.shop.propose().approval.read().reserved.coin, 8)
  assert.deepEqual(game.shop.counter.outputs, [2])
})

test('P2-B · revoke old frames, links, cursor, basis and delayed rejection on a spectator switch', async (t) => {
  const game = openExample()
  t.after(game.close)
  const { client, hud, tools } = player(t, game, 'Ada')
  const old = hud.read('scout')
  const purchase = (inputId: string) =>
    client.call({
      op: 'run',
      id: 'counter',
      action: 'buy',
      value: 3,
      inputId,
      basis: hud.read('counter').basis!,
    })
  purchase('in-one')
  const rejection = purchase('in-two')
  assert.ok(rejection.ok)
  assert.match(JSON.stringify(rejection), /supply.insufficient/)
  assert.doesNotMatch(JSON.stringify(rejection), /cash|observed|internal/)
  const ref = hud.read('counter').requests[1]
  const late = client.defer({ op: 'request', ref })
  client.authenticate('Bo')
  assert.equal(late(), undefined)
  await assert.rejects(tools.cli(['get', 'interface', 'counter']), /interface.unavailable/)
  const bo = openTools(client.dispatch, true, client.onReset)
  t.after(() => bo.close())
  const target = hud.read('counter')
  assert.deepEqual(target.view.fields, { stock: { meaning: 'available', unit: 'item', value: 5 } })
  assert.equal(target.view.condition, null)
  assert.deepEqual(target.view.actions, {})
  assert.deepEqual(target.requests, [])
  const cli = await bo.cli(['get', 'interface', 'counter'])
  const mcp = await bo.call('everlight.get_interface', { id: 'counter' })
  assert.deepEqual(cli.json.value, target)
  assert.deepEqual(mcp.result?.structuredContent, { ok: true, value: target })
  const hidden = await bo.call('everlight.get_interface_request', { ref })
  assert.deepEqual(hidden.result?.structuredContent, {
    ok: false,
    error: { code: 'interface.unavailable' },
  })
  assert.doesNotMatch(
    JSON.stringify([cli, mcp, hidden, await bo.describe(), hud.screen.tree]),
    /cash|items.add|unitPrice|observed|internal.inventory|supply.insufficient|Ada|stockUp|buy|balance|coin/,
  )
  client.authenticate('Ada')
  assert.equal(late(), undefined)
  error(client.call({ op: 'events', id: 'scout', after: old.eventCursor }), 'interface.resync')
  error(
    client.call({
      op: 'run',
      id: 'scout',
      action: 'spell',
      value: 1,
      inputId: 'in-new',
      basis: old.basis!,
    }),
    'interface.stale',
  )
  client.authenticate('Ada', true)
  error(client.call({ op: 'request', ref }), 'interface.unavailable')
  assert.equal(hud.read('counter').canSubmit, false)
  assert.deepEqual(game.shop.counter.outputs, [3])
})

test('P2-B · the same run label and generation never authorize a different execution', (t) => {
  const first = openExample(),
    second = openExample()
  t.after(first.close)
  t.after(second.close)
  const a = first.connect('Ada', true),
    b = second.connect('Ada', true)
  const ref = first.delegate()
  const r = a.call({ op: 'get', id: 'counter' })
  assert.ok(r.ok)
  const { basis } = r.value as PublicTarget
  assert.ok(basis)
  error(b.call({ op: 'request', ref }), 'interface.unavailable')
  error(
    b.call({ op: 'run', id: 'counter', action: 'buy', inputId: 'in-1', value: 2, basis }),
    'interface.stale',
  )
  first.close()
  error(a.call({ op: 'request', ref }), 'interface.unavailable')
  second.shop.change('emptyStock', 0)
  const fresh = b.call({ op: 'get', id: 'counter' })
  assert.ok(fresh.ok)
  const outcome = b.call({
    op: 'run',
    id: 'counter',
    action: 'buy',
    inputId: 'in-2',
    value: 1,
    basis: (fresh.value as PublicTarget).basis!,
  })
  assert.ok(outcome.ok)
  assert.match(JSON.stringify(outcome), /network.actionRejected/)
  assert.doesNotMatch(JSON.stringify(outcome), /internal.inventory/)
  assert.deepEqual(second.shop.counter.outputs, [])
})
