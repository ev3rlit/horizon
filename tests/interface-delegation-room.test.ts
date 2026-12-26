import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ok } from '../packages/engine/src/result.js'
import { memoryStore, type SaveStore } from '../packages/engine/src/persistence/index.js'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite.js'
import { openDelegatedShop } from '../examples/interface-intent/delegated-shop.js'
import { value } from '../examples/interface-intent/shop-network.js'

type Shop = Awaited<ReturnType<typeof openDelegatedShop>>
const slot = 'interface/rooms/market'
async function reserve(store: SaveStore) {
  const shop = await openDelegatedShop(store)
  await shop.advance(100_000)
  const before = await shop.read()
  assert.equal(await shop.submit(await shop.approve()), 'accepted')
  const after = await shop.read()
  assert.equal(after.room.revision, before.room.revision)
  assert.ok(after.revision > before.revision)
  return shop
}
async function observe(shop: Shop, ledger: number[], world: number[], outputs: number[]) {
  const s = await shop.read()
  const d = s.delegation
  assert.deepEqual([d.requests, d.reserved.coin, d.spent.coin], ledger)
  assert.deepEqual([s.cash, s.items, s.stock], world)
  assert.deepEqual(s.outputs, outputs)
  assert.equal(s.room.history[0]?.processed ?? 0, outputs.length)
  return s
}

test('P3-D · SQLite reopen after acceptance fences both the old owner and its review. Only the same unsent order can be resumed', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-delegation-'))
  const path = join(dir, 'market.db')
  let db = new DatabaseSync(path)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const original = await reserve(value(sqliteStore(db)))
  const before = await original.read()
  const ticket = before.delegation.orders[0].review
  await original.close()
  db.close()
  db = new DatabaseSync(path)
  const shop = await openDelegatedShop(value(sqliteStore(db)), { resume: true })
  t.after(shop.close)
  const reopened = await observe(shop, [1, 8, 0], [20, 0, 8], [])
  assert.equal(reopened.tick, 100_000)
  assert.equal(reopened.generation, before.generation + 1)
  assert.deepEqual(reopened.delegation.orders[0].review, ticket)
  assert.equal(
    (await shop.owner.transact(before.generation, () => assert.fail('stale operation'))).ok,
    false,
  )
  assert.notEqual(await shop.submit(ticket, 'R2'), 'accepted')
  assert.notEqual(await shop.commit(), 'applied')
  await observe(shop, [1, 8, 0], [20, 0, 8], [])
  assert.equal(await shop.resume(), true)
  assert.equal(await shop.commit(), 'applied')
  const { delegation } = await observe(shop, [1, 0, 8], [12, 2, 6], [2])
  assert.equal(delegation.orders[0].id, 'R1')
  assert.equal(delegation.orders[0].generation, shop.generation)
  assert.equal(delegation.orders[0].review.generation, original.generation)
})

test('P3-D · a cancellation, an edit or the original deadline can still retire the transferred reservation', async () => {
  for (const operation of ['cancel', 'edit', 'expire', 'beforeExpiry']) {
    const store = memoryStore()
    const accepted = await reserve(store)
    await accepted.close()
    const shop = await openDelegatedShop(store, { resume: true })
    try {
      if (operation === 'cancel') assert.ok(await shop.cancel())
      if (operation === 'edit') assert.equal(value(await shop.edit(1)).revision, 4)
      if (operation === 'expire' || operation === 'beforeExpiry') {
        assert.ok(await shop.resume())
        await shop.advance(operation === 'expire' ? 900_000 : 899_999)
      }
      await shop.commit()
      if (operation === 'beforeExpiry') await observe(shop, [1, 0, 8], [12, 2, 6], [2])
      else await observe(shop, [1, 0, 0], [20, 0, 8], [])
    } finally {
      await shop.close()
    }
  }
})

test('P3-D · restore a settled purchase, reject its old wire message and reread the receipt without another write', async (t) => {
  const store = memoryStore()
  const paid = await reserve(store)
  assert.equal(await paid.commit(), 'applied')
  const before = await paid.read()
  const original = before.delegation.orders[0].evidence!
  await paid.close()
  const shop = await openDelegatedShop(store, { resume: true })
  t.after(shop.close)
  const restored = await observe(shop, [1, 0, 8], [12, 2, 6], [2])
  const stale = value(
    await shop.owner.transact(shop.generation, async (_, room) => {
      value(await room.exchange('Ada', { kind: 'join', version: 1 }))
      return room.exchange('Ada', original.message)
    }),
  )
  assert.equal(stale.ok ? null : stale.error.code, 'network.epoch')
  for (let n = 0; n < 2; n++) assert.equal(await shop.resolve(), 'applied')
  assert.deepEqual((await shop.read()).delegation.orders[0].evidence, original)
  assert.deepEqual(await shop.read(), restored)
})

test('P3-D · late resolution uses the exact original peer, command, receipt, tick and debit, once, after an edit', async () => {
  for (const price of [3, 4]) {
    const store = memoryStore()
    const accepted = await reserve(store)
    await accepted.reprice(price)
    assert.equal(await accepted.commit('R1', true), 'pending')
    await accepted.close()
    const shop = await openDelegatedShop(store, { resume: true })
    try {
      await shop.reprice(4)
      value(await shop.edit(1))
      await shop.advance(1_000_001)
      const world = [20 - price * 2, 2, 6]
      const pending = await observe(shop, [1, 8, 0], world, [2])
      const projected = value(await shop.owner.transact(shop.generation, (h) => h.order('Ada', 'R1')))
      assert.equal(projected?.spent, null)
      const proof = pending.delegation.orders[0].evidence!
      assert.equal(proof.atUs, 100_000)
      assert.equal(proof.peer, 'Ada')
      assert.deepEqual(
        { command: proof.message, receipt: proof.receipt },
        pending.room.history[0].deliveries[0],
      )
      assert.equal(await shop.resolve(), 'applied')
      const settled = await observe(shop, [1, 0, price * 2], world, [2])
      assert.equal(settled.delegation.intent.revision, 4)
      assert.equal(settled.delegation.orders[0].review.revision, 3)
      assert.equal(settled.delegation.orders[0].recordRevision, 3)
      assert.equal(await shop.resolve(), 'applied')
      assert.deepEqual(await shop.read(), settled)
      assert.deepEqual(settled.room, pending.room)
    } finally {
      await shop.close()
    }
  }
})

test('P3-D · a takeover winner fences a purchase staged against the same revision, even before the old receipt returns', async (t) => {
  const memory = memoryStore()
  const barrier = () => {
    let resolve!: () => void
    const promise = new Promise<void>((finish) => {
      resolve = finish
    })
    return { resolve, promise }
  }
  const staged = barrier(),
    release = barrier()
  let pause = false
  const store: SaveStore = {
    read: memory.read,
    async write(key, expected, text) {
      if (pause) {
        staged.resolve()
        await release.promise
      }
      return memory.write(key, expected, text)
    },
  }
  const first = await reserve(store)
  t.after(first.close)
  const before = value(await memory.read(slot))
  pause = true
  const purchase = first.commit()
  await staged.promise
  assert.deepEqual(value(await memory.read(slot)), before)
  const successor = await openDelegatedShop(memory, { resume: true })
  t.after(successor.close)
  release.resolve()
  await assert.rejects(purchase, /interface.stale/)
  await assert.rejects(first.read(), /interface.closed/)
  await observe(successor, [1, 8, 0], [20, 0, 8], [])
  assert.ok(await successor.cancel())
  await observe(successor, [1, 0, 0], [20, 0, 8], [])
})

test('P3-D · two owners racing to reopen use a single successful conditional claim', async (t) => {
  const store = memoryStore()
  const first = await reserve(store)
  t.after(first.close)
  const openings = await Promise.allSettled([
    openDelegatedShop(store, { resume: true }),
    openDelegatedShop(store, { resume: true }),
  ])
  assert.equal(openings.filter((x) => x.status === 'rejected').length, 1)
  const opened = openings.find((x) => x.status === 'fulfilled')!
  const current = opened.value
  t.after(current.close)
  await assert.rejects(first.read(), /interface.stale/)
  assert.ok(await current.resume())
  assert.equal(await current.commit(), 'applied')
  await observe(current, [1, 0, 8], [12, 2, 6], [2])
})

test('P3-D · storage loss before/after CAS fences queued work and only the next owner can observe the result', async () => {
  for (const fault of ['before', 'after', 'wrongRevision']) {
    const store = memoryStore()
    let fail = false
    const old = await reserve({
      read: store.read,
      async write(key, expected, text) {
        if (!fail) return store.write(key, expected, text)
        if (fault !== 'before') value(await store.write(key, expected, text))
        if (fault === 'wrongRevision') return ok(expected + 2)
        throw Error('private storage path')
      },
    })
    fail = true
    const write = old.commit(),
      next = old.cancel()
    await Promise.all([
      assert.rejects(write, /^Error: interface.storage$/),
      assert.rejects(next, /interface.closed/),
    ])
    await assert.rejects(old.read(), /interface.closed/)
    await old.close()
    const restored = await openDelegatedShop(store, { resume: true })
    try {
      if (fault === 'before') await observe(restored, [1, 8, 0], [20, 0, 8], [])
      else await observe(restored, [1, 0, 8], [12, 2, 6], [2])
    } finally {
      await restored.close()
    }
  }
})

test('P3-C/D · cancellation and editing are ordered with the actual write, not its network response', async () => {
  for (const stop of ['cancel', 'edit'])
    for (const purchaseFirst of [false, true]) {
      const store = memoryStore()
      const shop = await reserve(store)
      const change = () => (stop === 'cancel' ? shop.cancel() : shop.edit(1))
      const actions = purchaseFirst ? [shop.commit(), change()] : [change(), shop.commit()]
      await Promise.all(actions)
      await shop.close()
      const reopened = await openDelegatedShop(store, { resume: true })
      try {
        if (purchaseFirst) await observe(reopened, [1, 0, 8], [12, 2, 6], [2])
        else await observe(reopened, [1, 0, 0], [20, 0, 8], [])
      } finally {
        await reopened.close()
      }
    }
})

test('P3-C/D · distinguish an unconfirmed charge from the unsent sibling when editing or revoking after takeover', async () => {
  for (const [first, second] of [
    ['A', 'B'],
    ['B', 'A'],
  ])
    for (const price of [3, 2]) {
      const store = memoryStore()
      const shop = await openDelegatedShop(store, { race: true })
      await shop.reprice(price)
      assert.equal(await shop.submit(await shop.approve(first), first), 'accepted')
      assert.equal(
        await shop.submit(await shop.approve(second), second),
        price === 3 ? 'rejected' : 'accepted',
      )
      assert.equal(await shop.commit(first, true), 'pending')
      assert.notEqual(await shop.commit(second), 'applied')
      await shop.close()
      const next = await openDelegatedShop(store, { race: true, resume: true })
      try {
        const count = price === 3 ? 1 : 2
        const world = [20 - 2 * price, 2, 6]
        await observe(next, [count, 2 * price * count, 0], world, [2])
        value(await next.edit(1))
        assert.ok(await next.revoke())
        assert.equal(await next.resolve(first), 'denied')
        await observe(next, [count, 2 * price, 0], world, [2])
        assert.equal(await next.recover(first), 'applied')
        const final = await observe(next, [count, 0, 2 * price], world, [2])
        assert.deepEqual(
          final.delegation.orders.map((o) => o.status),
          count === 1 ? ['applied'] : ['applied', 'rejected'],
        )
        assert.equal(final.delegation.orders[0].review.revision, 3)
        assert.equal(final.delegation.intent.revision, 4)
      } finally {
        await next.close()
      }
    }
})

test('P3-D · refuse corrupt totals, provenance and debit without claiming the slot. Lost original proof leaves a hold', async () => {
  for (const fault of ['generation', 'reservation', 'debit', 'receipt', 'actor', 'missing', 'lineage']) {
    const store = memoryStore()
    const first = await reserve(store)
    await first.commit('R1', true)
    await first.close()
    const entry = value(await store.read(slot))!
    const data = JSON.parse(entry.text)
    const order = data.delegation.orders[0]
    if (fault === 'generation') delete data.generation
    if (fault === 'reservation') data.delegation.reserved.coin = 0
    if (fault === 'debit') order.evidence.cost.coin = 2
    if (fault === 'receipt') order.evidence.receipt.session = 'other-4'
    if (fault === 'actor') order.evidence.peer = 'Bo'
    if (fault === 'missing') delete order.evidence
    if (fault === 'lineage') data.lineage = 'another'
    const corrupted: SaveStore = {
      read: () => ok({ ...entry, text: JSON.stringify(data) }),
      write: store.write,
    }
    if (fault === 'receipt' || fault === 'actor' || fault === 'missing') {
      // Hand the original immutable slot to the reader again after the claim.
      const shop = await openDelegatedShop(corrupted, { resume: true })
      try {
        corrupted.read = store.read
        const held = await observe(shop, [1, 8, 0], [12, 2, 6], [2])
        assert.equal(held.delegation.orders[0].status, 'unknown')
        assert.equal(
          value(await shop.owner.transact(shop.generation, (h) => h.order('Ada', 'R1')))?.spent,
          null,
        )
        assert.equal(await shop.recover(), 'unknown')
        assert.equal(await shop.resume(), false)
        await shop.cancel()
        await observe(shop, [1, 8, 0], [12, 2, 6], [2])
      } finally {
        await shop.close()
      }
    } else {
      await assert.rejects(openDelegatedShop(corrupted, { resume: true }), /interface.invalidArchive/)
      assert.deepEqual(value(await store.read(slot)), entry)
    }
  }
})

test('P3-D · a real Network write missing its delegation receipt cannot escape the private candidate', async (t) => {
  const store = memoryStore()
  const shop = await reserve(store)
  t.after(shop.close)
  const before = value(await store.read(slot))
  const result = await shop.owner.transact(shop.generation, async (host, room) =>
    host.commit('helper', 'R1', async () => {
      const packet = value(await room.exchange('Ada', { kind: 'join', version: 1 }))
      const receipt = value(
        await room.exchange('Ada', {
          version: 1,
          kind: 'act',
          session: room.session,
          epoch: packet.epoch,
          sequence: 1,
          id: 'buy',
          value: 2,
        }),
      )
      assert.equal(receipt.kind, 'receipt')
      return { status: 'unknown' }
    }),
  )
  assert.equal(result.ok ? null : result.error.code, 'interface.invalidArchive')
  assert.deepEqual(value(await store.read(slot)), before)
  const next = await openDelegatedShop(store, { resume: true })
  t.after(next.close)
  await observe(next, [1, 8, 0], [20, 0, 8], [])
})

test('P3-D · the two room debits stay attached to their own requests even when their sum and quantities match', async (t) => {
  const store = memoryStore()
  const shop = await openDelegatedShop(store, { race: true })
  await shop.reprice(2)
  for (const id of ['A', 'B']) assert.equal(await shop.submit(await shop.approve(id), id), 'accepted')
  assert.equal(await shop.commit('A'), 'applied')
  await shop.reprice(1)
  assert.equal(await shop.commit('B'), 'applied')
  const before = await observe(shop, [2, 0, 6], [14, 4, 4], [2, 2])
  assert.deepEqual(
    before.deliveries.map((d) => [d.request, d.sequence, d.cost.coin]),
    [
      ['A', 1, 4],
      ['B', 2, 2],
    ],
  )
  await shop.close()
  const entry = value(await store.read(slot))!
  for (const fault of ['amounts', 'proofs', 'assignment']) {
    const changed = JSON.parse(entry.text)
    const [a, b] = changed.delegation.orders
    if (fault === 'amounts') {
      a.evidence.cost.coin = 2
      b.evidence.cost.coin = 4
    } else if (fault === 'proofs') {
      const original = a.evidence
      a.evidence = b.evidence
      b.evidence = original
    } else changed.deliveries[0].request = 'B'
    if (fault !== 'assignment') {
      a.spent.coin = 2
      b.spent.coin = 4
    }
    const corrupted: SaveStore = {
      read: () => ok({ ...entry, text: JSON.stringify(changed) }),
      write: store.write,
    }
    await assert.rejects(
      openDelegatedShop(corrupted, { race: true, resume: true }),
      /interface.invalidArchive/,
    )
    assert.deepEqual(value(await store.read(slot)), entry)
  }
  const restored = await openDelegatedShop(store, { race: true, resume: true })
  t.after(restored.close)
  const after = await observe(restored, [2, 0, 6], [14, 4, 4], [2, 2])
  assert.deepEqual(after.deliveries, before.deliveries)
  assert.deepEqual(
    after.delegation.orders.map((o) => o.spent.coin),
    [4, 2],
  )
})
