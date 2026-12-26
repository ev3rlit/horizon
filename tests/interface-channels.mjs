// Run after the core and CLI builds. These cases cross real process and stdio boundaries.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import expected from '../docs/features/interface-intent/p2-expected.json' with { type: 'json' }
import { openLiveExample } from '../examples/interface-intent/live.ts'
import { openHud } from '../examples/interface-intent/hud.ts'
import { openMcp, runCli } from '../scripts/interface-intent/channels.mjs'

async function attach(t, game, subject = 'Ada', readOnly = false) {
  const [local, terminal, remote] = [0, 1, 2].map(() => game.host.attach(subject, readOnly))
  const hud = openHud(local.connection, { inputId: () => 'in-H1', deliver: () => true })
  const tools = await openMcp(remote, readOnly)
  t.after(async () => {
    await tools.close()
    hud.close()
    local.close()
    terminal.close()
    remote.close()
  })
  async function cli(...args) {
    const packet = await runCli(terminal, readOnly ? [...args, '--read-only'] : args)
    const { protocolVersion, requestId, ...body } = packet.response
    assert.equal(protocolVersion, '1')
    assert.equal(typeof requestId, 'string')
    assert.equal(packet.code, body.ok ? 0 : 1)
    assert.equal(packet.stderr, '')
    assert.deepEqual(JSON.parse(packet.stdout), packet.response)
    return body
  }
  async function mcp(op, args = {}) {
    const { result } = await tools.call('everlight.interface_' + op, args)
    assert.equal(result.isError, !result.structuredContent.ok)
    assert.equal(result.content.length, 1)
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result.structuredContent
  }
  async function compare(id, options = {}) {
    const args = options.events ? ['--events'] : options.ref ? ['--ref', options.ref] : []
    const [a, b, c] = await Promise.all([
      hud.read(id, options),
      cli('inspect', 'interface', id, ...args),
      mcp('read', { id, ...options }),
    ])
    assert.deepEqual(a, b)
    assert.deepEqual(a, c)
    return a
  }
  async function catalog(key) {
    const listing = expected.catalog[key].map((entry) => ({
      ...entry,
      id: entry.target === 'Scout' ? game.ids.scout : game.ids.shop,
      ...(readOnly ? { canSubmit: false, canResolve: false } : {}),
    }))
    for (const reply of [hud.list(), await cli('get', 'interfaces'), await mcp('list')])
      assert.deepEqual(reply, { ok: true, value: listing })
  }
  return { hud, cli, mcp, compare, catalog, terminal, remote, local, tools }
}
function start(t, options) {
  const game = openLiveExample(options)
  t.after(game.close)
  return game
}

test('P2-A · the HUD, CLI process and MCP stdio read the same purchase at 0, 20 and 50 ms', async (t) => {
  const g = start(t)
  const id = g.ids.shop
  g.approve()
  g.execute()
  const { hud, catalog, compare, cli, mcp } = await attach(t, g)
  await catalog('ada')
  let basis
  for (const timeUs of [0, 20_000, 50_000]) {
    if (timeUs) {
      const copy = g.shop.counter.poll(timeUs)
      assert.equal(copy.items, timeUs === 20_000 ? 0 : 2)
      assert.equal(copy.cash, 12)
    }
    const view = await compare(id)
    basis ??= view.value.basis
    assert.ok(basis)
    assert.deepEqual(view, { ok: true, value: { ...expected.views.shop20, id, basis, timeUs } })
    assert.deepEqual(await compare(id, { ref: 'R1' }), {
      ok: true,
      value: { ...expected.results.applied, id },
    })
    assert.match(hud.frame().text, /보유 2개.*구매 완료.*8코인/)
  }
  const args = { id, basis, inputId: 'R1', action: 'buy', value: 2 }
  const refused = await cli(
    'run',
    'interface',
    id,
    '--basis',
    basis,
    '--input-id',
    'R1',
    '--action',
    'buy',
    '--value',
    '2',
  )
  assert.equal(refused.error.code, 'interface.argument')
  assert.deepEqual(await mcp('run', args), refused)
  assert.deepEqual(g.shop.counter.outputs, [2])
  assert.deepEqual(g.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
  assert.equal(g.order.report().ledger.requests, 1)
})

test('P2-A · acceptance, cancellation and expiry are visible before any purchase is committed', async (t) => {
  for (const status of ['cancelled', 'rejected']) {
    const g = start(t)
    const id = g.ids.shop
    const { compare } = await attach(t, g)
    g.approve()
    const ref = 'R1'
    const accepted = {
      ...expected.results.pending,
      id,
      recordRevision: 1,
      status: 'accepted',
      delivery: 'none',
      evaluation: { goal: 'pending', orders: 'met', cost: 'pending', verdict: 'pending' },
    }
    assert.deepEqual(await compare(id, { ref }), { ok: true, value: accepted })
    assert.deepEqual(g.shop.counter.outputs, [])
    if (status === 'cancelled') assert.ok(g.order.approval.cancel('Ada'))
    else g.shop.counter.poll(900_000)
    g.execute()
    assert.deepEqual(await compare(id, { ref }), {
      ok: true,
      value: {
        ...accepted,
        status,
        recordRevision: 2,
        cost: { unit: 'coin', limit: 8, reserved: 0, spent: 0 },
        evaluation: { ...accepted.evaluation, cost: 'met' },
      },
    })
    assert.deepEqual(g.shop.counter.state(), { stock: 8, cash: 20, items: 0 })
    assert.deepEqual(g.shop.counter.outputs, [])
  }
})

test('P2-A/B · read-only connections cannot settle, acknowledge events, open a second order or run controls', async (t) => {
  const g = start(t, { loseReply: true })
  const id = g.ids.shop
  g.approve()
  g.execute()
  g.shop.counter.poll(20_000)
  g.alerts.ring(true)
  const snapshot = () =>
    structuredClone({
      order: g.order.report(),
      stamp: g.shop.stamp(),
      stock: g.shop.counter.state(),
      payouts: g.shop.counter.outputs,
      pending: g.alerts.pending(),
      attempts: g.alerts.attempts,
      history: g.alerts.history(),
      scout: g.scout.port.observe(),
    })
  const before = snapshot()
  const view = await attach(t, g, 'Ada', true)
  const traces = [view.terminal, view.remote].map((binding) => t.mock.method(binding, 'prepare'))
  const pending = { ok: true, value: { ...expected.results.pending, id } }
  async function inspect() {
    await view.catalog('ada')
    const reply = await view.compare(id)
    const { basis } = reply.value
    assert.deepEqual(reply, { ok: true, value: { ...expected.views.shop20, id, basis } })
    assert.deepEqual(await view.compare(id, { ref: 'R1' }), pending)
    assert.deepEqual(await view.compare(g.ids.scout, { events: true }), {
      ok: true,
      value: { gap: false, entries: [expected.events.entries[0]] },
    })
    assert.deepEqual(snapshot(), before)
    return basis
  }
  const basis = await inspect()
  assert.equal(
    (
      await view.cli(
        'run',
        'interface',
        id,
        '--basis',
        basis,
        '--action',
        'buy',
        '--input-id',
        'in-new',
        '--value',
        '1',
      )
    ).error.code,
    'permission.denied',
  )
  assert.equal(
    (await view.cli('resolve', 'interface', id, '--ref', 'R1')).error.code,
    'permission.denied',
  )
  assert.equal((await view.tools.list()).length, 2)
  for (const name of ['interface_run', 'interface_resolve', 'run', 'execute']) {
    assert.equal((await view.tools.call('everlight.' + name, { id })).error.code, -32602)
  }
  assert.deepEqual(snapshot(), before)
  assert.equal(await inspect(), basis)
  const operations = ['list', 'read', 'read', 'read']
  for (const trace of traces) {
    const requests = trace.mock.calls.map((call) => call.arguments[0])
    assert.deepEqual(
      requests.map((q) => q.op),
      [...operations, ...operations],
    )
    assert.ok(requests.every((q) => q.readOnly === true))
    trace.mock.restore()
  }
  assert.equal(g.alerts.pending().length, 1)
  const helper = await attach(t, g, 'helper')
  await helper.catalog('helper')
  assert.deepEqual(await helper.compare(id), expected.denied)
  // A denied account read purges the HUD menu. Discover authorized references again.
  assert.deepEqual(helper.hud.list().value[0].refs, ['R1'])
  const settled = { ok: true, value: { ...expected.results.helper, id } }
  assert.deepEqual(await helper.mcp('resolve', { id, ref: 'R1' }), settled)
  assert.deepEqual(await helper.cli('resolve', 'interface', id, '--ref', 'R1'), settled)
  assert.deepEqual(helper.hud.resolve(id, 'R1'), settled)
  assert.deepEqual(await view.compare(id, { ref: 'R1' }), {
    ok: true,
    value: { ...expected.results.applied, id, recordRevision: 3 },
  })
  assert.deepEqual(g.shop.counter.outputs, [2])
  assert.equal(g.order.report().ledger.spent.coin, 8)
})

test('P2-B · discard both late bodies, CLI diagnostics and all HUD controls across a principal switch', async (t) => {
  const g = start(t)
  g.approve()
  g.execute()
  g.shop.counter.poll(50_000)
  const id = g.ids.shop
  const client = await attach(t, g)
  await client.catalog('ada')
  await client.compare(id)
  await client.compare(id, { ref: 'R1' })
  const terminal = runCli(client.terminal, ['inspect', 'interface', id, '--ref', 'R1'])
  const late = client.tools.call('everlight.interface_read', { id })
  for (const binding of [client.local, client.terminal, client.remote]) binding.authenticate('Bo')
  const [packet, reply] = await Promise.all([terminal, late])
  assert.equal(packet.response.error.code, 'interface.stale')
  assert.equal(reply.result.structuredContent.error.code, 'interface.stale')
  assert.doesNotMatch(
    JSON.stringify([packet, reply, client.hud.frame()]),
    /Ada|cash|items|잔액|buy|R1|internal|observed|trace|goal|cost/,
  )
  assert.deepEqual(await client.tools.list(), [])
  const bo = await attach(t, g, 'Bo')
  await bo.catalog('bo')
  const result = await bo.compare(id)
  const basis = result.value.basis
  assert.deepEqual(result, { ok: true, value: { ...expected.views.bo50, id, basis } })
  assert.deepEqual(client.hud.read(id), result)
  assert.doesNotMatch(JSON.stringify(bo.hud.frame()), /잔액|구매|보유|R1/)
  for (const ref of ['R1', 'no-such-order'])
    assert.deepEqual(await bo.compare(id, { ref }), expected.denied)
  assert.deepEqual(
    await bo.mcp('run', { id, basis, inputId: 'in-2', action: 'buy', value: 1 }),
    expected.denied,
  )
  assert.deepEqual(g.shop.counter.outputs, [2])
})

test('P2-B · switch each connection after preparing its private reply and before delivery', async (t) => {
  const g = start(t)
  g.approve()
  g.execute()
  const id = g.ids.shop
  const client = await attach(t, g)
  const prepared = []
  for (const binding of [client.terminal, client.remote]) {
    const prepare = binding.prepare
    t.mock.method(binding, 'prepare', (request) => {
      const deliver = prepare(request)
      prepared.push(deliver())
      binding.authenticate('Bo')
      return deliver
    })
  }
  const [packet, reply] = await Promise.all([
    runCli(client.terminal, ['inspect', 'interface', id, '--ref', 'R1']),
    client.tools.call('everlight.interface_read', { id, ref: 'R1' }),
  ])
  const order = { ok: true, value: { ...expected.results.applied, id } }
  assert.deepEqual(prepared, [order, order])
  const stale = { ok: false, error: { ...expected.denied.error, code: 'interface.stale' } }
  assert.deepEqual(JSON.parse(packet.stdout), { protocolVersion: '1', requestId: null, ...stale })
  assert.equal(packet.stderr, '')
  assert.deepEqual(reply.result.structuredContent, stale)
  assert.deepEqual(reply.result.content, [{ type: 'text', text: JSON.stringify(stale) }])
  assert.deepEqual(g.shop.counter.outputs, [2])
  assert.equal(g.order.report().ledger.spent.coin, 8)
})

test('P2-B · restoring the same policy number requires a fresh basis even on a fresh connection', async (t) => {
  const g = start(t)
  const id = g.ids.shop
  const first = await attach(t, g)
  const original = (await first.compare(id)).value
  g.limit('Ada', 0)
  const limited = await attach(t, g)
  const restricted = (await limited.compare(id)).value
  assert.deepEqual(restricted.values, { stock: 8 })
  assert.deepEqual(restricted.actions, {})
  g.restore(0)
  const restored = await attach(t, g)
  const fresh = (await restored.compare(id)).value
  assert.deepEqual(fresh, { ...original, basis: fresh.basis })
  assert.equal(new Set([original.basis, restricted.basis, fresh.basis]).size, 3)
  const action = { id, action: 'buy', inputId: 'in-restored', value: 1 }
  const stale = await restored.mcp('run', { ...action, basis: original.basis })
  assert.deepEqual(stale, { ok: false, error: { ...expected.denied.error, code: 'interface.stale' } })
  assert.deepEqual(g.shop.counter.outputs, [])
  const result = await restored.mcp('run', { ...action, basis: fresh.basis })
  assert.equal(result.value.status, 'applied')
  assert.deepEqual(g.shop.counter.state(), { stock: 7, cash: 16, items: 1 })
  assert.deepEqual(g.shop.counter.outputs, [1])
})

test('P2-C · a one-point change keeps the same rounded text but changes the decision on every channel', async (t) => {
  const g = start(t)
  const id = g.ids.scout
  const { compare, hud } = await attach(t, g)
  hud.list()
  let previous
  for (const commit of [0, 1]) {
    if (commit) g.scout.change(1)
    const reply = await compare(id)
    const { basis } = reply.value
    assert.ok(basis && basis !== previous)
    previous = basis
    const hp = 799 + commit
    const condition = 5 * hp >= 4 * 1000
    const values = { hp, maxHp: 1000, potions: 2, mana: 1 }
    assert.deepEqual(reply, {
      ok: true,
      value: { ...expected.views.scout799, id, basis, commit, values, condition },
    })
    assert.equal(hud.frame().ratio, hp / 1000)
    assert.match(hud.frame().text, condition ? /80%.*달성/ : /80%.*미달/)
  }
  assert.equal(g.scout.receipts.length, 0)
})

test('P2-C · one physical action, two structured retries, two publications and three deliveries', async (t) => {
  const g = start(t)
  const id = g.ids.scout
  const { hud, compare, cli, mcp } = await attach(t, g)
  hud.list()
  const { value } = await compare(id)
  const { basis } = value
  assert.deepEqual(value, { ...expected.views.scout799, id, basis })
  assert.equal(hud.frame().ratio, 0.799)
  const applied = { ok: true, value: { ...expected.results.direct, id } }
  assert.deepEqual(hud.key('Enter', true), applied)
  async function retry(action, result) {
    const inputId = 'in-H1'
    const args = ['--basis', basis, '--action', action, '--input-id', inputId, '--value', '1']
    assert.deepEqual(await cli('run', 'interface', id, ...args), result)
    assert.deepEqual(await mcp('run', { id, basis, inputId, action, value: 1 }), result)
  }
  await retry('potion', applied)
  await retry('spell', {
    ok: false,
    error: { ...expected.denied.error, code: 'interface.conflict' },
  })
  assert.deepEqual(await compare(id, { ref: 'in-H1' }), applied)
  assert.equal(g.scout.receipts.length, 1)
  assert.deepEqual((await compare(id)).value.values, {
    hp: 799 + 30,
    maxHp: 1000,
    potions: 2 - 1,
    mana: 1,
  })
  g.alerts.bind(hud.receive)
  g.alerts.ring(true)
  hud.configure({ language: 'en', fontSize: 24, muted: true, reducedMotion: true })
  assert.ok(g.alerts.retry('Alerts.1.0').ok)
  assert.ok(g.alerts.ring().ok)
  assert.deepEqual(await compare(id, { events: true }), { ok: true, value: expected.events })
  assert.equal(g.alerts.attempts.length, 3)
  assert.equal(g.scout.receipts.length, 1)
})
test('P2-D · new direct purchase returns a public rejection, never its private price', async (t) => {
  const g = start(t)
  g.shop.change('reprice', 21)
  const id = g.ids.shop
  const { hud, compare, mcp, cli } = await attach(t, g)
  hud.list()
  const {
    value: { basis },
  } = await compare(id)
  const args = { id, basis, inputId: 'in-B1', action: 'buy', value: 1 }
  const result = { ok: true, value: { ...expected.results.insufficient, id } }
  assert.deepEqual(await mcp('run', args), result)
  assert.deepEqual(
    await cli(
      'run',
      'interface',
      id,
      '--basis',
      basis,
      '--input-id',
      args.inputId,
      '--action',
      'buy',
      '--value',
      '1',
    ),
    result,
  )
  assert.deepEqual(await compare(id, { ref: args.inputId }), result)
  assert.match(hud.frame().text, /자원 부족/)
  assert.deepEqual(g.shop.counter.state(), { stock: 8, cash: 20, items: 0 })
})
