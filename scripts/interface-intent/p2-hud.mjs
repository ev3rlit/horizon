// P2 01 · node --import tsx scripts/interface-intent/p2-hud.mjs
// Observe the existing examples in memory. Keep trusted diagnostics separate from viewer data.
import assert from 'node:assert/strict'
import { compileScout, mountScoutHud } from '../../examples/interface-intent/scout.ts'
import { demoShop, openShop } from '../../examples/interface-intent/shop.ts'

function recovery() {
  const events = []
  const scout = compileScout({ initial: 799, maxHp: 1000, potions: 2 }).open('threshold', {
    publish: (name) => events.push(name),
  })
  const { port, receipts } = scout
  const hud = mountScoutHud(scout)
  const { screen } = hud
  try {
    const read = () => {
      const { commit, values, condition } = port.observe()
      return {
        commit,
        hp: values.hp,
        condition,
        text: screen.item('percent').text,
        ratio: screen.item('health').ratio,
        status: screen.item('status').text,
      }
    }
    const threshold = [read()]
    scout.change(1)
    threshold.push(read())
    const buttons = screen.items.filter(({ node }) => node.kind === 'button').map(({ node }) => node.id)
    const actions = port.observe().actions
    screen.focus('potion')
    const enter = () => ({
      handled: screen.key('Enter'),
      inputs: port.stats().inputs,
      receipts: receipts.length,
    })
    const beforeId = enter()
    const sameId = {
      pad: hud.drink('H1', 'pad'),
      button: hud.drink('H1', 'button'),
      structured: port.invoke('H1', 'potion', 1),
    }
    const afterId = enter()
    assert.deepEqual([beforeId.receipts, afterId.receipts], [0, 1])
    const sample = port.observe()
    const frame = {
      text: {},
      labels: {},
      locale: 'en-US',
      size: 24,
      theme: 'light',
      direction: 'ltr',
      family: 'sans-serif',
    }
    const label = () => screen.item('potion').node.label
    const labels = [label()]
    screen.presentContext({ ...frame, version: 1 })
    labels.push(label())
    screen.presentContext({ ...frame, version: 2, labels: { potion: 'Drink' } })
    labels.push(label())
    assert.deepEqual(port.observe(), sample)
    assert.deepEqual(events, ['consumed', 'healed'])
    return {
      threshold,
      buttons,
      actions,
      beforeId,
      sameId,
      afterId,
      labels,
      receipts: receipts.length,
      events,
    }
  } finally {
    hud.close()
    scout.close()
  }
}

function submit(shop) {
  const order = shop.propose()
  assert.ok(order.approval.approve('Ada'))
  assert.equal(order.submit('helper', 'R1').status, 'accepted')
  order.execute('helper', 'R1')
  return order
}

function purchase() {
  // demoShop owns the actual approval screen. Use a separate run to attach a viewer.
  const ui = demoShop()
  const shop = openShop()
  const { counter } = shop
  const viewer = shop.viewer('Ada')
  const { client } = viewer
  const seen = []
  const stop = client.subscribe((sample) => seen.push(sample))
  try {
    const order = submit(shop)
    const ada = client.observe()
    assert.deepEqual(ada, ui.initial.observation)
    const frames = [20_000, 50_000].map((timeUs) => {
      const replica = counter.poll(timeUs)
      if (timeUs === 20_000) assert.equal(order.confirm('helper', 'R1'), ui.confirmed)
      const view = client.observe()
      return { replica, commit: view.commit, viewerItems: view.values.items }
    })
    assert.deepEqual(
      frames.map(({ replica }) => replica),
      [ui.delayed, ui.fresh],
    )
    assert.equal(order.execute('helper', 'R1').status, 'applied')
    assert.deepEqual(order.retry().value, ui.initial.receipt)
    const replay = counter.outputs
    assert.deepEqual(replay, [2])

    const deliver = viewer.frame()
    viewer.authenticate('Bo')
    const delayedFrame = deliver()
    const boBuy = client.buy('R1', 2)
    const bo = client.observe()
    stop()
    assert.deepEqual(seen.slice(2), [bo])
    assert.deepEqual(bo.values, { stock: 6 })
    assert.doesNotMatch(JSON.stringify(bo), /cash|items|internal|buy|stockUp/)
    const caller = { subjects: seen.map((s) => s.subject), retainedAdaCash: seen[1].values.cash }
    const host = { request: order.report().request.id, requests: order.report().ledger.requests }
    // Positive control: a new direct write on another port is not a read or an envelope retry.
    viewer.authenticate('Ada')
    const direct = { accepted: client.buy('R1', 2), outputs: counter.outputs }
    return { host, ada, frames, replay, bo, delayedFrame, boBuy, caller, direct }
  } finally {
    stop()
    shop.close()
  }
}

function lateRejection() {
  const shop = openShop({ loseReply: true })
  const viewer = shop.viewer('Ada')
  try {
    shop.change('emptyStock', 0)
    const order = submit(shop)
    const pending = order.report().evaluation.verdict
    const seen = []
    viewer.client.subscribe((s) => seen.push(s))
    viewer.authenticate('Bo')
    const helper = order.confirm('helper', 'R1')
    const hostCode = order.report().receipt.result.error.code
    const bo = viewer.client.observe()
    assert.deepEqual(seen.slice(1), [bo])
    assert.doesNotMatch(JSON.stringify(bo), /cash|items|internal|actionRejected/)
    return { pending, helper, hostCode, boValues: bo.values, deliveriesAfterConfirm: seen.length - 2 }
  } finally {
    shop.close()
  }
}

function insufficient() {
  const scout = compileScout({ potions: 0 }).open('empty')
  const shop = openShop()
  try {
    const { port } = scout
    const empty = port.observe()
    const invoke = port.invoke('H1', 'potion', 1)
    assert.deepEqual(port.observe(), empty)
    const { client } = shop.viewer('Ada')
    const price = 21
    shop.change('reprice', price)
    const before = client.observe()
    const buy = client.buy('expensive', 1)
    const after = client.observe()
    assert.deepEqual(after, before)
    assert.deepEqual(shop.counter.outputs, [])
    return {
      potion: {
        ada: { actions: Object.keys(empty.actions), potions: empty.values.potions, invoke },
        host: { receiptCode: scout.receipts[0].error.code },
      },
      purchase: {
        ada: { actions: Object.keys(before.actions), buy, before: before.values, after: after.values },
        host: { reprice: price, outputs: shop.counter.outputs },
      },
    }
  } finally {
    scout.close()
    shop.close()
  }
}

console.log(
  JSON.stringify({
    scout: recovery(),
    shop: purchase(),
    lateRejection: lateRejection(),
    insufficient: insufficient(),
  }),
)
