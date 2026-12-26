// P3-D. Only the room is persisted. Combine the public APIs in an isolated
// experiment and compare the actual saved bytes with a direct-action control.
import assert from 'node:assert/strict'
import { createApprovalHost } from 'everlight-engine/interface'
import { remote, replica } from 'everlight-engine/network'
import { memoryStore } from 'everlight-engine/persistence'
import { cash, items, shopPlan, value } from '../../examples/interface-intent/shop-network.ts'

const histories = [
  { revision: 3, plan: 'P2', request: 'R1', expiresUs: 900_000 },
  { revision: 4, plan: 'P3', request: 'R2', expiresUs: 800_000 },
]
async function join(room) {
  const ada = replica('Ada')
  const link = remote(ada, (m) => room.exchange(ada.id, m))
  value(await link.join())
  return { ada, link }
}

async function save(store, paid, history) {
  const room = value(await shopPlan.rooms(store).create('market', { seed: 7 }))
  try {
    value(await room.advanceToTick(100_000))
    const { ada, link } = await join(room)
    // Keep the envelope externally for a later confirm. act() alone sends nothing.
    const write = value(ada.act('buy', 2))
    const persisted = async () => value(await store.read('network/rooms/market')).text
    const before = await persisted()
    let receipt
    let ledger = null
    if (history) {
      const { revision, plan, request, expiresUs } = history
      const binding = {
        scope: room.session,
        generation: 1,
        intent: 'I7',
        revision,
        plan,
        planRevision: 1,
        step: 'S1',
        actor: 'Ada',
        delegate: 'helper',
        target: 'Counter',
        action: write.id,
        value: write.value,
        effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'],
      }
      const approval = createApprovalHost({
        owner: ada.id,
        binding,
        limits: { coin: 8 },
        expiresUs,
        inspect: () => ({
          binding,
          allowed: ada.actions().some((a) => a.id === binding.action),
          satisfied: room.read(items) >= 2,
          timeUs: room.tick,
          cost: { coin: 8 },
        }),
      })
      assert.ok(approval.approve(ada.id))
      const accepted = approval.submit('helper', request, binding)
      assert.equal(accepted.status, 'accepted')
      assert.equal(accepted.reserved.coin, 8)
      assert.equal(await persisted(), before)
      if (paid) {
        // The room is asynchronous. Hold the charge until the original receipt arrives.
        let sent
        const waiting = approval.commit(request, () => {
          sent = link.send(write)
          return { status: 'unknown' }
        })
        assert.equal(waiting.status, 'unknown')
        receipt = value(await sent)
        assert.ok(receipt.result.ok)
        approval.settle(request, 'applied')
      }
      ledger = approval.read()
      assert.deepEqual(ledger, {
        revision,
        request,
        requests: 1,
        status: paid ? 'applied' : 'accepted',
        reserved: { coin: paid ? 0 : 8 },
        spent: { coin: paid ? 8 : 0 },
      })
    } else if (paid) {
      receipt = value(await link.send(write))
      assert.ok(receipt.result.ok)
    }
    const text = await persisted()
    assert.deepEqual(JSON.parse(text), room.archive())
    return { text, write, receipt, ledger }
  } finally {
    await room.close()
  }
}

// No approval, delegate, request ID or deadline goes into this function.
async function restore(store, write, receipt) {
  const room = value(await shopPlan.rooms(store).resume('market'))
  try {
    const { link } = await join(room)
    const saved = room.archive()
    assert.notEqual(room.session, write.session)
    assert.equal(room.tick, 100_000)
    const stale = await room.exchange('Ada', write)
    assert.equal(stale.error.code, 'network.epoch')
    const confirmed = await link.confirm(write)
    if (receipt) {
      assert.deepEqual(value(confirmed), receipt)
      assert.deepEqual(value(await link.confirm(write)), receipt)
    } else assert.equal(confirmed.error.code, 'network.unprocessed')
    assert.deepEqual(room.archive(), saved)
    const state = {
      cash: room.read(cash),
      items: room.read(items),
      outputs: room.outbox().map((o) => o.output.value),
    }
    assert.deepEqual(
      state,
      receipt ? { cash: 12, items: 2, outputs: [2] } : { cash: 20, items: 0, outputs: [] },
    )
    return {
      sessions: [write.session, room.session],
      tick: room.tick,
      stale: stale.error.code,
      confirm: confirmed.ok ? 'original receipt' : confirmed.error.code,
      ...state,
    }
  } finally {
    await room.close()
  }
}

// Contrast a new host restored from the game snapshot alone with a resumed room.
async function gameOnly(text, write) {
  const host = value(shopPlan.resume('snapshot', JSON.parse(text).snapshot))
  try {
    const { link } = await join(host)
    const result = await link.confirm(write)
    assert.equal(result.error.code, 'network.unprocessed')
    return {
      tick: host.tick,
      cash: host.read(cash),
      items: host.read(items),
      confirm: result.error.code,
    }
  } finally {
    host.dispose()
  }
}

async function compare(paid) {
  const control = await save(memoryStore(), paid)
  const runs = []
  for (const history of histories) {
    const store = memoryStore()
    const { text, write, receipt, ledger } = await save(store, paid, history)
    assert.equal(text, control.text)
    assert.deepEqual(write, control.write)
    assert.deepEqual(receipt, control.receipt)
    const restored = await restore(store, write, receipt)
    runs.push({ history, ledger, restored })
  }
  assert.notDeepEqual(runs[0].ledger, runs[1].ledger)
  assert.deepEqual(runs[0].restored, runs[1].restored)
  const snapshot = await gameOnly(control.text, control.write)
  const { tick, cash, items } = runs[0].restored
  assert.deepEqual(snapshot, { tick, cash, items, confirm: 'network.unprocessed' })
  return {
    sameBytesAsUndelegated: true,
    roomRevision: JSON.parse(control.text).revision,
    snapshot,
    runs,
  }
}

console.log(JSON.stringify({ accepted: await compare(false), applied: await compare(true) }))
