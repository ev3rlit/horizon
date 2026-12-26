import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from '../packages/cli/src/cli.js'
import { createInterfaceRegistry, type InterfaceExchange } from '../packages/cli/src/interface.js'
import { memoryStore, type SaveStore } from '../packages/engine/src/persistence/index.js'
import { ok } from '../packages/engine/src/result.js'
import { openShopComparison } from '../examples/interface-intent/compared-shop.js'
import { openDelegatedShop } from '../examples/interface-intent/delegated-shop.js'
import { value } from '../examples/interface-intent/shop-network.js'

function cli(exchange: InterfaceExchange) {
  const registry = createInterfaceRegistry(exchange)
  return async (command: string, denied = false) => {
    const result = await runCli([...command.split(' '), '--json'], registry, 'handoff', () => ({
      project: '.',
      permissions: ['read', 'control'],
      read: async () => assert.fail('No player command should load the private save'),
    }))
    const reply = JSON.parse(result.stdout)
    assert.equal(reply.ok, !denied, result.stdout)
    if (denied) {
      assert.match(reply.error.code, /^interface\.(denied|stale)$/)
      assert.equal(reply.value, undefined)
    }
    return reply.value
  }
}

const blocked = { stop: 'unconfirmed', checked: [], unchecked: ['keep', 'buy'] }

test('P4-B/P5-D · HUD to CLI handoff keeps one original receipt across an edit, takeover and audience changes', async (t) => {
  const store = memoryStore()
  const shop = await openDelegatedShop(store)
  await shop.advance(100_000)
  const approved = await shop.approve()
  assert.equal(await shop.submit(approved), 'accepted')
  // The original hold is 8, the actual debit is 6 and the edited goal only needs one item.
  await shop.reprice(3)
  assert.equal(await shop.commit('R1', true), 'pending')
  const pending = await shop.read()
  const proof = pending.delegation.orders[0].evidence!
  assert.deepEqual(proof.cost, { coin: 6 })
  assert.deepEqual(pending.room.history[0].deliveries[0], {
    command: proof.message,
    receipt: proof.receipt,
  })

  const panel = openShopComparison(shop)
  const ada = await panel.attach('Ada')
  const [{ id, refs }] = value(ada.hud.list())
  assert.deepEqual(refs, ['R1'])
  const original = value(ada.hud.read(id, { ref: refs[0] }))
  assert.match(ada.hud.frame().text, /주문 결과 대기.*8코인 예약/)
  assert.deepEqual(ada.summary(), { orders: 1, reserved: 8, spent: null })
  const inspect = 'inspect interface ' + id + ' --ref R1'
  const read = cli(ada.exchange)
  const received = await read(inspect)
  assert.deepEqual(original, received)
  assert.deepEqual(received.comparison, blocked)
  assert.equal(received.currentRevision, 3)
  assert.equal(received.status, 'pending')
  const initial = await read('inspect interface ' + id)
  assert.equal(initial.criterion.minimum, 2)
  assert.equal(initial.condition, true)
  assert.deepEqual(await shop.read(), pending)
  assert.equal(value(await shop.edit(1)).revision, 4)
  assert.deepEqual(await read(inspect), { ...received, currentRevision: 4 })
  const edited = await read('inspect interface ' + id)
  assert.equal(edited.criterion.minimum, 1)
  assert.notEqual(edited.basis, initial.basis)
  await read('resolve interface ' + id + ' --ref R1', true)

  const queued = ada.exchange({ op: 'read', id, ref: 'R1' })
  const bo = await panel.attach('Bo')
  assert.equal((await queued).ok, false)
  assert.equal(ada.hud.frame().text, '')
  assert.deepEqual(ada.hud.frame().buttons, [])
  assert.equal(ada.summary(), undefined)
  assert.equal(ada.hud.read(id, { ref: 'R1' }).ok, false)
  await read(inspect, true)
  const visitor = cli(bo.exchange)
  assert.deepEqual(await visitor('get interfaces'), [
    { id, target: 'Counter', canSubmit: false, canResolve: false, refs: [] },
  ])
  const stock = await visitor('inspect interface ' + id)
  assert.deepEqual(stock.values, { stock: 6 })
  assert.equal(stock.condition, null)
  assert.deepEqual(bo.summary(), undefined)
  value(bo.hud.list())
  value(bo.hud.read(id))
  assert.doesNotMatch(bo.hud.frame().text, /코인|주문|예약|R1|Ada/)
  await visitor(inspect, true)
  await visitor('resolve interface ' + id + ' --ref R1', true)
  await visitor(
    'run interface ' + id + ' --action buy --value 1 --input-id in-extra --basis ' + stock.basis,
    true,
  )
  panel.close()
  await shop.close()

  const restored = await openDelegatedShop(store, { resume: true })
  t.after(restored.close)
  await restored.reprice(4)
  const after = openShopComparison(restored)
  t.after(after.close)
  const helper = await after.attach('helper')
  const act = cli(helper.exchange)
  const [resumed] = await act('get interfaces')
  assert.notEqual(resumed.id, id)
  assert.deepEqual(resumed.refs, refs)
  assert.equal(resumed.canResolve, true)
  assert.equal(helper.summary(), undefined)
  const resolve = 'resolve interface ' + resumed.id + ' --ref R1'
  await act('resolve interface ' + id + ' --ref R1', true)
  await act('resolve interface ' + resumed.id + ' --ref R2', true)
  assert.deepEqual(await act('inspect interface ' + resumed.id + ' --ref R1'), {
    id: resumed.id,
    ref: 'R1',
    status: 'pending',
    recordRevision: 2,
  })
  const before = await restored.read()
  assert.deepEqual(before.delegation.orders, pending.delegation.orders)
  const [applied, duplicate] = await Promise.all([act(resolve), act(resolve)])
  assert.deepEqual(applied, { id: resumed.id, ref: 'R1', status: 'applied', recordRevision: 3 })
  assert.deepEqual(duplicate, applied)
  const settled = await restored.read()
  assert.deepEqual(await act(resolve), applied)
  assert.deepEqual(await restored.read(), settled)
  assert.deepEqual(settled.room, before.room)
  assert.deepEqual([settled.cash, settled.items, settled.stock, settled.outputs], [14, 2, 6, [2]])
  assert.equal(settled.room.history[0].processed, 1)
  const ledger = settled.delegation
  assert.deepEqual(
    [ledger.requests, ledger.replacements, ledger.reserved.coin, ledger.spent.coin],
    [1, 0, 0, 6],
  )
  assert.equal(ledger.orders.length, 1)
  assert.deepEqual(ledger.orders[0].review, approved)
  assert.deepEqual(ledger.orders[0].evidence, proof)
  assert.deepEqual(ledger.orders[0].spent, { coin: 6 })
  const owner = await after.attach('Ada')
  await act(resolve, true)
  const result = await cli(owner.exchange)('inspect interface ' + resumed.id + ' --ref R1')
  assert.deepEqual([result.intentRevision, result.currentRevision], [3, 4])
  assert.deepEqual(result.comparison, {
    stop: 'complete',
    checked: ['keep', 'buy'],
    unchecked: [],
    selected: 'keep',
  })
  assert.deepEqual(owner.summary(), { orders: 1, reserved: 0, spent: 6 })
  assert.deepEqual(await restored.read(), settled)
})

test('P4-B · a lost receipt blocks an affordable sibling and a damaged proof never authorizes a substitute', async (t) => {
  const store = memoryStore()
  const shop = await openDelegatedShop(store, { race: true })
  await shop.reprice(2)
  const a = await shop.approve('A')
  const b = await shop.approve('B')
  assert.equal(await shop.submit(a), 'accepted')
  assert.equal(await shop.commit('R1', true), 'pending')
  assert.equal(await shop.submit(b, 'R2'), 'rejected')
  const desk = openShopComparison(shop)
  const ada = await desk.attach('Ada')
  const [{ id }] = value(ada.hud.list())
  assert.deepEqual(
    (await cli(ada.exchange)('inspect interface ' + id + ' --ref R1')).comparison,
    blocked,
  )
  const helper = await desk.attach('helper')
  const resolve = { op: 'resolve', id, ref: 'R1' }
  assert.equal((await helper.exchange({ ...resolve, readOnly: true })).ok, false)
  const queued = helper.exchange(resolve)
  await desk.attach('Bo')
  assert.equal((await queued).ok, false)
  assert.equal((await helper.exchange(resolve)).ok, false)
  assert.equal((await shop.read()).delegation.orders[0].status, 'pending')
  desk.close()
  await shop.close()

  const entry = value(await store.read('interface/rooms/market'))!
  const archive = JSON.parse(entry.text)
  delete archive.delegation.orders[0].evidence
  const damaged: SaveStore = {
    read: () => ok({ ...entry, text: JSON.stringify(archive) }),
    write: store.write,
  }
  const restored = await openDelegatedShop(damaged, { race: true, resume: true })
  damaged.read = store.read
  t.after(restored.close)
  const current = openShopComparison(restored)
  t.after(current.close)
  const reader = await current.attach('Ada')
  const [target] = value(reader.hud.list())
  const record = await cli(reader.exchange)('inspect interface ' + target.id + ' --ref R1')
  assert.equal(record.status, 'unknown')
  assert.deepEqual(record.comparison, blocked)
  assert.deepEqual(reader.summary(), { orders: 1, reserved: 4, spent: null })
  const agent = await current.attach('helper')
  const check = 'resolve interface ' + target.id + ' --ref R1'
  assert.equal((await cli(agent.exchange)(check)).status, 'unknown')
  value(agent.hud.list())
  value(agent.hud.read(target.id, { ref: 'R1' }))
  assert.notEqual(agent.hud.frame().text, '')
  await restored.revoke()
  await cli(agent.exchange)(check, true)
  assert.equal(agent.hud.frame().text, '')
  const end = await restored.read()
  assert.deepEqual([end.cash, end.items, end.stock, end.outputs], [16, 2, 6, [2]])
  assert.deepEqual(
    [
      end.delegation.requests,
      end.delegation.replacements,
      end.delegation.reserved.coin,
      end.delegation.spent.coin,
    ],
    [1, 0, 4, 0],
  )
  assert.equal(end.room.history[0].processed, 1)
})
