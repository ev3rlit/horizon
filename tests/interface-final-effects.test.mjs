import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  game,
  increment,
  payload,
  ref,
  restoreGame,
  sequence,
  when,
} from 'everlight-engine/composition'
import { previewPlan } from 'everlight-engine/interface'
import { memoryStore } from 'everlight-engine/persistence'
import { compileWorlds } from 'everlight-engine/worlds'
import { openDelegatedScout } from '../examples/interface-intent/delegated-scout.ts'
import { openPlannedScout } from '../examples/interface-intent/planned-scout.ts'
import { openDelegatedShop } from '../examples/interface-intent/delegated-shop.ts'
import { openShopComparison } from '../examples/interface-intent/compared-shop.ts'

// Watch only successful writes. Reconstruct transfers from the published game,
// independently of the shop's read(), its approval policy and its cost report.
function recordMarket() {
  const store = memoryStore()
  const records = []
  return {
    records,
    store: {
      read: store.read,
      async write(slot, expected, text) {
        const saved = await store.write(slot, expected, text)
        if (saved.ok) records.push(JSON.parse(text))
        return saved
      },
    },
  }
}

function transfers(records, price) {
  let balance = 20
  let units = 0
  const result = []
  for (const { room, delegation, deliveries } of records) {
    const snapshot = restoreGame(room.snapshot)
    const read = (field) => snapshot.read(ref('Counter', field))
    try {
      const paid = balance - read('cash')
      const bought = read('items') - units
      assert.equal(read('stock'), 8 - read('items'))
      assert.equal(paid, bought * read('unitPrice'))
      if (bought !== 0) {
        assert.equal(bought, 2)
        const { request, commit, cost } = deliveries.at(-1)
        assert.equal(cost.coin, paid)
        assert.equal(commit, room.revision)
        const receipt = room.history[0].deliveries.at(-1)
        assert.equal(receipt.command.value, bought)
        assert.equal(receipt.receipt.result.ok, true)
        const order = delegation.orders.find((entry) => entry.id === request)
        assert.deepEqual(order.evidence.message, receipt.command)
        assert.deepEqual(order.evidence.receipt, receipt.receipt)
        result.push([request, paid])
      }
      units = read('items')
      balance = read('cash')
      assert.equal(room.history[0]?.processed ?? 0, result.length)
      assert.equal(deliveries.length, result.length)
      assert.deepEqual(
        room.outbox.map(({ output }) => [output.name, output.value]),
        result.map(() => ['supplied', 2]),
      )
      const { reserved, spent, orders } = delegation
      let charge = 0
      let hold = 0
      for (const order of orders) {
        const actual = result.find(([id]) => order.id === id)?.[1]
        assert.equal(order.review.plan, order.id)
        if (order.status === 'accepted') assert.equal(actual, undefined)
        else assert.ok(actual > 0)
        if (order.status === 'applied') charge += actual
        else {
          assert.ok(['accepted', 'pending'].includes(order.status))
          hold += 2 * price
        }
      }
      assert.equal(spent.coin, charge)
      assert.equal(reserved.coin, hold)
      assert.ok(spent.coin + reserved.coin <= 8)
    } finally {
      snapshot.dispose()
    }
  }
  return result
}

for (const price of [2, 3]) {
  for (const [a, b] of [
    ['A', 'B'],
    ['B', 'A'],
  ]) {
    test(
      'P3-C/D, P4-B · ' + a + ' then ' + b + ' at ' + price + ' coins, lost response and takeover',
      async (t) => {
        const { records, store } = recordMarket()
        const first = await openDelegatedShop(store, { race: true })
        t.after(first.close)
        await first.reprice(price)
        const reviews = await Promise.all([first.approve(a), first.approve(b)])
        const both = price === 2
        const submit = (ticket) => first.submit(ticket, ticket.plan)
        assert.deepEqual(await Promise.all(reviews.map(submit)), [
          'accepted',
          both ? 'accepted' : 'rejected',
        ])
        assert.equal(records.at(-1).delegation.reserved.coin, both ? 8 : 6)

        // Reverse execution order when both fit. Exactly the attempted order
        // can have an effect before its confirmation, even after a takeover.
        const [sent, other] = both ? [b, a] : [a, b]
        assert.equal(await first.commit(sent, true), 'pending')
        const writes = records.length
        assert.notEqual(await first.commit(other), 'applied')
        const desk = openShopComparison(first, sent)
        t.after(desk.close)
        const ada = await desk.attach('Ada')
        const [{ id }] = ada.hud.list().value
        const pending = ada.hud.read(id, { ref: sent }).value
        assert.deepEqual(pending.comparison, {
          stop: 'unconfirmed',
          checked: [],
          unchecked: ['keep', 'buy'],
        })
        assert.deepEqual(pending.cost, { unit: 'coin', spent: null, reserved: 2 * price })
        assert.equal(records.length, writes)

        const next = await openDelegatedShop(store, { race: true, resume: true })
        t.after(next.close)
        await assert.rejects(first.commit(other), /interface.stale/)
        assert.equal(await next.resume(other), false)
        assert.deepEqual(transfers(records, price), [[sent, 2 * price]])
        await next.reprice(1)
        assert.deepEqual(await Promise.all([next.resolve(sent), next.resolve(sent)]), [
          'applied',
          'applied',
        ])
        assert.equal(await next.resume(other), both)
        if (both) assert.equal(await next.commit(other), 'applied')
        else assert.notEqual(await next.commit(other), 'applied')
        await next.close()

        const last = await openDelegatedShop(store, { race: true, resume: true })
        t.after(last.close)
        const settled = records.at(-1)
        assert.equal(await last.resolve(sent), 'applied')
        assert.equal(await last.resume(other), false)
        assert.equal(records.at(-1), settled)
        assert.deepEqual(
          transfers(records, price),
          both
            ? [
                [sent, 4],
                [other, 2],
              ]
            : [[sent, 6]],
        )
        const { requests, reserved, spent, replacements } = settled.delegation
        assert.deepEqual([requests, reserved.coin, spent.coin, replacements], [both ? 2 : 1, 0, 6, 0])
      },
    )
  }
}

async function pendingMarket(t, store = memoryStore(), pending = true) {
  const shop = await openDelegatedShop(store)
  t.after(shop.close)
  const ticket = await shop.approve()
  assert.equal(await shop.submit(ticket), 'accepted')
  if (pending) assert.equal(await shop.commit('R1', true), 'pending')
  const desk = openShopComparison(shop)
  t.after(desk.close)
  return { store, shop, ticket, desk }
}

async function liveOrder(t, viewer, pending = true, store) {
  const market = await pendingMarket(t, store, pending)
  const panel = await market.desk.attach(viewer)
  const [{ id, refs }] = panel.hud.list().value
  assert.deepEqual(refs, ['R1'])
  const read = () => panel.hud.read(id, { ref: 'R1' })
  assert.equal(read().value.status, pending ? 'pending' : 'accepted')
  assert.notEqual(panel.hud.frame().text, '')
  return { ...market, panel, read, id }
}

// An RPC must not be needed to retire a synchronous HUD or its derived summary.
async function assertRetired({ panel, read, id }) {
  assert.equal(panel.hud.frame().text, '')
  assert.deepEqual(panel.hud.frame().buttons, [])
  assert.equal(panel.summary(), undefined)
  assert.equal(read().ok, false)
  assert.equal(panel.hud.list().ok, false)
  assert.equal((await panel.exchange({ op: 'resolve', id, ref: 'R1' })).ok, false)
}

test('P2-B, P3-C · revocation clears the helper HUD before a transport refresh', async (t) => {
  for (const pending of [true, false]) {
    const order = await liveOrder(t, 'helper', pending)
    const { shop, ticket } = order
    assert.ok(await shop.revoke())
    await assertRetired(order)
    assert.equal(await shop.submit(ticket, 'R2'), 'denied')
    assert.equal(await shop.commit(), 'denied')
    const { delegation, cash, stock, items, outputs } = await shop.read()
    assert.deepEqual(
      [delegation.requests, delegation.reserved.coin, delegation.spent.coin],
      [1, pending ? 8 : 0, 0],
    )
    assert.deepEqual([cash, stock, items, outputs], pending ? [12, 6, 2, [2]] : [20, 8, 0, []])
  }
})

test('P3-A/D, P5-D · direct HUD reads follow a real edit and settlement without a CLI call', async (t) => {
  const { shop, panel, ticket, id, read } = await liveOrder(t, 'Ada')
  const original = panel.hud.read(id).value
  assert.equal(original.criterion.minimum, 2)
  assert.equal((await shop.edit(1)).value.revision, 4)
  assert.equal(panel.hud.frame().text, '')
  const updated = panel.hud.read(id).value
  assert.equal(updated.criterion.minimum, 1)
  assert.notEqual(updated.basis, original.basis)
  const pending = read().value
  assert.deepEqual([pending.status, pending.intentRevision, pending.currentRevision], ['pending', 3, 4])
  assert.deepEqual(panel.summary(), { orders: 1, reserved: 8, spent: null })

  assert.equal(await shop.resolve(), 'applied')
  assert.equal(panel.hud.frame().text, '')
  assert.deepEqual(panel.summary(), { orders: 1, reserved: 0, spent: 8 })
  const settled = read().value
  assert.deepEqual([settled.status, settled.intentRevision, settled.currentRevision], ['applied', 3, 4])
  assert.deepEqual(settled.cost, { unit: 'coin', reserved: 0, spent: 8 })
  assert.equal(await shop.submit(ticket, 'R2'), 'conflict')
  const { cash, stock, items, outputs } = await shop.read()
  assert.deepEqual([cash, stock, items, outputs], [12, 6, 2, [2]])
})

for (const operation of ['close', 'takeover', 'stale write']) {
  test('P3-D, P5-D · old owner HUD loses order and budget on ' + operation, async (t) => {
    const order = await liveOrder(t, 'Ada')
    const { panel, store, shop, ticket } = order
    assert.deepEqual(panel.summary(), { orders: 1, reserved: 8, spent: null })
    if (operation === 'close') await shop.close()
    else {
      const next = await openDelegatedShop(operation === 'takeover' ? store : { ...store }, {
        resume: true,
      })
      t.after(next.close)
      assert.equal(next.generation, shop.generation + 1)
      if (operation === 'stale write') await assert.rejects(shop.cancel(), /interface.stale/)
      assert.equal(await next.submit(ticket, 'R2'), 'conflict')
      assert.equal((await next.read()).delegation.orders[0].status, 'pending')
    }
    await assertRetired(order)
  })
}

test('P2-B, P3-D · simultaneous owner and panel changes never restore superseded observations', async (t) => {
  for (const order of ['write first', 'attach first', 'after one microtask', 'after attach']) {
    for (const change of ['edit', 'resolve', 'revoke', 'takeover', 'close']) {
      const { store, shop, desk } = await pendingMarket(t)
      const label = order + ' / ' + change
      async function write() {
        if (change === 'takeover') {
          const next = await openDelegatedShop(store, { resume: true })
          t.after(next.close)
        } else if (change === 'edit') assert.ok((await shop.edit(1)).ok)
        else if (change === 'resolve') assert.equal(await shop.resolve(), 'applied')
        else if (change === 'revoke') assert.ok(await shop.revoke())
        else await shop.close()
      }
      const first = order === 'write first' ? write() : undefined
      const attaching = desk.attach(change === 'revoke' ? 'helper' : 'Ada')
      if (order === 'after attach') await attaching
      if (order === 'after one microtask') await Promise.resolve()
      const [opened, written] = await Promise.allSettled([attaching, first ?? write()])
      assert.equal(written.status, 'fulfilled', label)
      if (change === 'edit' || change === 'resolve') {
        assert.equal(opened.status, 'fulfilled', label)
        const { hud } = opened.value
        const [{ id }] = hud.list().value
        const item = hud.read(id, { ref: 'R1' }).value
        assert.equal(item.currentRevision, change === 'edit' ? 4 : 3, label)
        assert.equal(item.status, change === 'edit' ? 'pending' : 'applied', label)
      } else if (opened.status === 'rejected') {
        assert.match(opened.reason.message, /interface\.(closed|stale|denied)/, label)
      } else {
        assert.equal(opened.value.hud.frame().text, '', label)
        assert.equal(opened.value.summary(), undefined, label)
        assert.equal(opened.value.hud.list().ok, false, label)
      }
    }
  }
})

test('P2-B · a failed display cannot mask a committed revocation or interrupt another display', async (t) => {
  for (const failure of ['stage', 'publish', 'close']) {
    const { shop, desk } = await pendingMarket(t)
    let fail = false
    let cleared = 0
    shop.watch({
      stage() {
        if (fail && failure === 'stage') throw Error('projection failed')
        return () => {
          if (fail) throw Error('publication failed')
        }
      },
      clear() {
        cleared++
        throw Error('clear failed')
      },
    })
    const panel = await desk.attach('helper')
    const [{ id }] = panel.hud.list().value
    const read = () => panel.hud.read(id, { ref: 'R1' })
    assert.equal(read().value.status, 'pending')
    fail = true
    if (failure === 'close') await shop.close()
    else {
      assert.equal(await shop.revoke(), true)
      assert.equal((await shop.read()).delegation.revoked, true)
    }
    await assertRetired({ panel, id, read })
    assert.equal(cleared, 1)
  }
})

test('P3-D · failed storage fences the view without publishing a speculative settlement', async (t) => {
  const store = memoryStore()
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  let pause = false
  const order = await liveOrder(t, 'Ada', true, {
    read: store.read,
    async write(...args) {
      if (!pause) return store.write(...args)
      entered.resolve()
      await release.promise
      throw Error('storage offline')
    },
  })
  pause = true
  const result = order.shop.resolve()
  await entered.promise
  try {
    assert.deepEqual(order.panel.summary(), { orders: 1, reserved: 8, spent: null })
    assert.equal(order.read().value.status, 'pending')
  } finally {
    release.resolve()
  }
  await assert.rejects(result, /interface.storage/)
  await assertRetired(order)
  const next = await openDelegatedShop(store, { resume: true })
  t.after(next.close)
  assert.equal((await next.read()).delegation.orders[0].status, 'pending')
  assert.equal(await next.resolve(), 'applied')
  const { cash, stock, items, outputs } = await next.read()
  assert.deepEqual([cash, stock, items, outputs], [12, 6, 2, [2]])
})

test('P3-B · a scoped replacement loses its reservation at expiry, even after a successful recheck', async (t) => {
  for (const time of [999_999, 1_000_000]) {
    const battle = openDelegatedScout('scope', 1)
    t.after(battle.close)
    const { host } = battle
    const station = host.review('Ada', 'Heal')
    assert.ok(host.approve('Ada', station))
    assert.ok(host.check('Helper', station, 'check'))
    battle.closeStation()
    const next = host.replace('Helper', 'Heal', 'potion')
    assert.equal(host.submit('Helper', 'R', next), 'rejected')
    assert.ok(host.check('Helper', next, 'check'))
    assert.equal(host.submit('Helper', 'R', next), 'accepted')
    assert.equal(host.read().reserved.potions, 1)
    const before = battle.state()
    battle.advanceToTick(time)
    const allowed = time < 1_000_000
    for (let i = 0; i < 2; i++) assert.equal(await battle.commit('R'), allowed ? 'applied' : 'rejected')
    const after = battle.state()
    const { requests, replacements, spent, reserved } = host.read()
    assert.deepEqual(
      [requests, replacements, reserved.potions, spent.potions],
      [1, 1, 0, Number(allowed)],
    )
    assert.equal(before.potions - after.potions, spent.potions)
    assert.equal(after.hp - before.hp, 30 * spent.potions)
    assert.equal(after.mana, before.mana)
    assert.deepEqual(after.events, allowed ? ['consumed', 'healed'] : [])
  }
})

test('P4-A/D · equal damage totals with a different order require another preview and approval', async (t) => {
  const scout = openPlannedScout(61)
  t.after(scout.close)
  const updates = []
  scout.port.subscribe(({ commit, values }) =>
    updates.push([commit, values.hp, values.potions, values.mana]),
  )
  scout.replaceDamage([4, 7])
  const initial = scout.state()
  assert.equal(scout.compare().selected, 'potion')
  assert.ok(scout.approve())
  scout.replaceDamage([7, 4])
  assert.equal(await scout.apply(), 'stale')
  assert.equal(scout.simulations(), 4)
  assert.deepEqual(
    scout.sorted(false).map((row) => row.hp),
    [80, 90],
  )
  assert.equal(await scout.apply(), 'rejected')
  assert.deepEqual(scout.state(), initial)
  assert.equal(scout.host.read().requests, 0)
  assert.deepEqual(updates, [[0, 61, 1, 1]])
  assert.ok(scout.approve())
  assert.equal(await scout.apply(), 'applied')
  assert.equal(await scout.apply(), 'applied')
  const final = scout.state()
  assert.deepEqual(updates, [
    [0, 61, 1, 1],
    [1, 80, 0, 1],
  ])
  assert.deepEqual(final.events, ['consumed', 'healed'])
  assert.deepEqual(scout.host.read().spent, {
    potions: initial.potions - final.potions,
    mana: initial.mana - final.mana,
  })
})

test('P4-C · separate forecasts capture different effects while a queued live input is untouched', (t) => {
  const field = ref('Bank', 'total')
  const plan = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'bank',
        clock: { source: 'manual', hz: 10 },
        game: game(
          entity(
            'Bank',
            component('total', 0),
            when(
              event('buy'),
              sequence(
                increment(field, payload()),
                emit('pay', field),
                emit('file', field),
                emit('send', field),
              ),
            ),
          ),
        ),
      },
    ],
  })
  const live = plan.create()
  t.after(() => live.close())
  const bank = live.instantiate('bank', 'owner', 73)
  const calls = []
  live.subscribe(bank, ({ output }) => calls.push([output.name, output.value]))
  live.start(bank)
  live.post(bank, 'buy', 2)
  const saved = live.snapshot(bank)
  const stats = live.stats()
  const expected = (n) => [
    ['pay', n],
    ['file', n],
    ['send', n],
  ]
  for (const value of [3, 5]) {
    const report = previewPlan(
      plan,
      saved,
      { steps: 1, inputs: [{ step: 0, event: 'buy', value }] },
      { pay: 'capture', file: 'capture', send: 'capture' },
    )
    assert.deepEqual(
      report.requests.map(({ output }) => [output.name, output.value]),
      [...expected(2), ...expected(2 + value)],
    )
    assert.deepEqual(calls, [])
    assert.deepEqual(live.snapshot(bank), saved)
    assert.deepEqual(live.stats(), stats)
  }
  live.step(bank)
  assert.deepEqual(calls, expected(2))
  assert.equal(live.read(bank, field), 2)
})
