// Same live owner, transport functions and order as repeat.mjs. Receive complete
// responses (including HUD presentation) before stopping each interval.
import assert from 'node:assert/strict'
import { openHud } from '../../examples/interface-intent/hud.ts'
import { openLiveExample } from '../../examples/interface-intent/live.ts'
import { openMcp, runCli } from './channels.mjs'
import { protocol, reference } from './p2-protocol.mjs'

const subjects = ['Ada', 'Bo']
async function connect(host, clients) {
  for (const subject of subjects) {
    const bindings = ['HUD', 'CLI', 'MCP'].map(() => host.attach(subject))
    const [local, cli, remote] = bindings
    const hud = openHud(local.connection)
    const mcp = await openMcp(remote)
    clients.set(subject, {
      HUD(id) {
        return { body: hud.read(id), frame: hud.frame() }
      },
      CLI: (id) => runCli(cli, ['inspect', 'interface', id]),
      MCP: (id) => mcp.call('everlight.interface_read', { id }),
      cleared() {
        assert.deepEqual(hud.frame(), { text: '', ratio: undefined, focus: undefined, buttons: [] })
      },
      async close() {
        await mcp.close()
        hud.close()
        for (const binding of bindings) binding.close()
      },
    })
  }
}

async function disconnect(clients) {
  await Promise.all([...clients.values()].map((client) => client.close()))
  clients.clear()
}

// Validate a closed envelope, including all secondary output surfaces. Only
// assign a reference index after comparing the unmodified opaque IDs and bases.
function receive(packet, medium, scope, responses) {
  if (medium === 'HUD') {
    const full = scope === 'Ada-0'
    assert.deepEqual(packet.frame, {
      text: full
        ? '조건 달성 · 재고 6개 · 잔액 12코인 · 보유 2개 · 코인을 지불하고 지정한 수량만큼 물품 구매 · 구매 1개 (1~3)'
        : '재고 6개',
      ratio: undefined,
      focus: undefined,
      buttons: full ? [{ id: 'buy', label: '구매 1개 (1~3)', disabled: true }] : [],
    })
    responses.hudFrames++
    return packet.body
  }
  if (medium === 'CLI') {
    assert.equal(packet.code, 0)
    assert.equal(packet.stderr, '')
    const { protocolVersion, requestId, ...body } = packet.response
    assert.equal(protocolVersion, '1')
    assert.match(requestId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
    responses.cliJson++
    return body
  }
  const { structuredContent: body } = packet.result
  assert.deepEqual(packet, {
    jsonrpc: '2.0',
    id: 2,
    result: {
      isError: false,
      structuredContent: body,
      content: [{ type: 'text', text: JSON.stringify(body) }],
    },
  })
  responses.mcpJsonRpc++
  responses.mcpText++
  return body
}

export function checkView(body, id, scope, bases) {
  const index = protocol.scopes.indexOf(scope)
  const { view } = reference.scopes[index]
  const basis = body.value?.basis
  assert.match(basis, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
  if (!bases.has(scope)) {
    assert.ok(![...bases.values()].includes(basis), 'Basis reused across scopes')
    bases.set(scope, basis)
  }
  assert.deepEqual(body, { ok: true, value: { ...view, id, basis: bases.get(scope) } })
  return index
}

function counters(stats, id) {
  const counts = protocol.scopes.map(() => 0)
  for (const entry of stats.builds) {
    assert.equal(entry.id, id)
    assert.equal(entry.commit, protocol.commit)
    const index = protocol.scopes.indexOf(entry.subject + '-' + entry.revision)
    assert.equal(counts[index], 0)
    assert.ok(entry.count > 0)
    counts[index] = entry.count
  }
  return counts
}

function owner(live) {
  const { ledger, evaluation, delivery, result } = live.order.report()
  assert.equal(ledger.status, 'applied')
  assert.equal(ledger.request, 'R1')
  assert.equal(ledger.revision, 3)
  assert.equal(delivery, 'delivered')
  assert.deepEqual(evaluation, { goal: 'met', orders: 'met', cost: 'met', verdict: 'met' })
  assert.deepEqual(result, {
    status: 'applied',
    commit: 1,
    atUs: 0,
    effects: {
      'cash.debit': 8,
      'items.add': 2,
      'stock.remove': 2,
      'supplied.emit': 1,
    },
  })
  const state = {
    ...live.shop.counter.state(),
    requests: ledger.requests,
    spent: ledger.spent.coin,
    reserved: ledger.reserved.coin,
    outputs: [...live.shop.counter.outputs],
  }
  assert.deepEqual(state, protocol.owner)
  return state
}

export async function sample(index, clock) {
  const setup = clock()
  const live = openLiveExample({ boRevision: 0 })
  const {
    host,
    ids: { shop: id },
  } = live
  const clients = new Map()
  try {
    live.approve()
    assert.equal(live.execute().status, 'applied')
    assert.deepEqual(live.shop.counter.poll(protocol.timeUs), {
      timeUs: 20_000,
      sampleUs: 0,
      items: 0,
      cash: 12,
    })
    owner(live)
    const ready = clock()
    await connect(host, clients)
    const connected = clock()
    let before = host.stats()
    assert.deepEqual(before, { checks: 0, retained: 0, builds: [] })
    const retained = [before.retained]
    const responses = { hudFrames: 0, cliJson: 0, mcpJsonRpc: 0, mcpText: 0 }
    const bases = new Map()
    const readNs = [],
      checks = [],
      builds = [],
      views = []
    let counts = counters(before, id)
    let start, end, switchNs
    for (const [i, [medium, scope]] of protocol.requests.entries()) {
      if (i === 8) {
        retained.push(before.retained)
        const change = clock()
        for (const subject of subjects) live.limit(subject, 1)
        for (const client of clients.values()) client.cleared()
        await disconnect(clients)
        await connect(host, clients)
        switchNs = Number(clock() - change)
        const fresh = host.stats()
        assert.deepEqual(fresh, { ...before, retained: 0 })
        retained.push(fresh.retained)
      }
      const client = clients.get(scope.split('-')[0])
      const sent = clock()
      start ??= sent
      const packet = await client[medium](id)
      end = clock()
      readNs.push(Number(end - sent))
      const body = receive(packet, medium, scope, responses)
      const group = checkView(body, id, scope, bases)
      views.push(group)
      const after = host.stats()
      const next = counters(after, id)
      assert.equal(after.checks, before.checks + 1)
      for (const [g, count] of next.entries()) {
        if (g !== group) assert.equal(count, counts[g])
        else assert.ok(count > 0 && count >= counts[g])
      }
      checks.push(after.checks - before.checks)
      builds.push(next[group] - counts[group])
      counts = next
      before = after
    }
    retained.push(before.retained)
    assert.equal(bases.size, 4)
    return {
      index,
      phase: index < protocol.warmup ? 'warmup' : 'sample',
      setupNs: Number(ready - setup),
      connectNs: Number(connected - ready),
      elapsedNs: Number(end - start),
      switchNs,
      readNs,
      views,
      checks,
      builds,
      counts,
      excess: counts.map((n) => Math.max(0, n - protocol.allowance)),
      retained,
      responses,
      owner: owner(live),
    }
  } finally {
    try {
      await disconnect(clients)
    } finally {
      live.close()
    }
  }
}
