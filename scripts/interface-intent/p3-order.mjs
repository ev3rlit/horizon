// P3-C/D. Follow one approval through the existing shop's live owner, including
// changes to inspect() input. No process restart or replacement approval here.
import assert from 'node:assert/strict'
import { openLiveExample } from '../../examples/interface-intent/live.ts'
import { value } from '../../examples/interface-intent/shop-network.ts'

function ledger(order) {
  const { status, revision, requests, reserved, spent } = order.approval.read()
  return { status, revision, requests, reserved: reserved.coin, spent: spent.coin }
}

function stop(phase) {
  const game = openLiveExample()
  try {
    const { order, shop } = game
    const { approval } = order
    // The HUD normally approves and submits in one callback. Split at the host boundary.
    assert.ok(approval.approve('Ada'))
    const submitted = phase !== 'before'
    const paid = phase === 'applied'
    if (submitted) assert.equal(order.submit('helper', 'R1').status, 'accepted')
    if (paid) game.execute()
    const before = ledger(order)
    if (phase === 'withdraw') {
      game.limit('Ada', 1)
      game.restore(2)
    } else {
      assert.equal(approval.cancel('Ada'), !paid)
    }
    const after = ledger(order)
    assert.deepEqual(after, {
      status: paid ? 'applied' : 'cancelled',
      revision: 3,
      requests: Number(submitted),
      reserved: 0,
      spent: paid ? 8 : 0,
    })
    assert.equal(approval.approve('Ada'), false)
    assert.equal(order.submit('helper', 'R1').status, submitted ? after.status : 'conflict')
    assert.equal(order.submit('helper', 'R2').status, 'conflict')
    game.execute()
    assert.deepEqual(ledger(order), after)
    assert.deepEqual(shop.counter.outputs, paid ? [2] : [])
    assert.equal(shop.counter.state().cash, 20 - after.spent)
    return { before, after }
  } finally {
    game.close()
  }
}

function deadline(timeUs) {
  const game = openLiveExample()
  try {
    const { order, shop } = game
    game.approve()
    const accepted = ledger(order)
    const epoch = shop.counter.epoch
    shop.counter.poll(timeUs)
    shop.counter.reconnect()
    assert.equal(shop.stamp().timeUs, timeUs)
    assert.equal(shop.stamp().generation, 4)
    assert.equal(shop.counter.epoch, epoch + 1)
    assert.equal(shop.propose(), order)
    assert.deepEqual(ledger(order), accepted)
    assert.equal(accepted.reserved, 8)
    game.execute()
    const after = ledger(order)
    const paid = timeUs < 900_000
    assert.deepEqual(after, {
      ...accepted,
      status: paid ? 'applied' : 'rejected',
      reserved: 0,
      spent: paid ? 8 : 0,
    })
    assert.deepEqual(shop.counter.outputs, paid ? [2] : [])
    return { timeUs, epoch: [epoch, shop.counter.epoch], accepted, after }
  } finally {
    game.close()
  }
}

function delayed(price) {
  const game = openLiveExample({ loseReply: true })
  try {
    const { order, shop, host, ids } = game
    const ada = host.attach('Ada').connection
    const read = { op: 'read', id: ids.shop, ref: 'R1' }
    function sample() {
      const { status, recordRevision, intentRevision, cost, throughUs } = value(ada.call(read))
      assert.equal(intentRevision, 3)
      assert.equal(throughUs, 1_000_000)
      return {
        owner: ledger(order),
        status,
        recordRevision,
        displayedSpend: cost.spent,
        cash: shop.counter.state().cash,
      }
    }
    game.approve()
    const accepted = sample()
    shop.change('reprice', price)
    game.execute()
    shop.change('reprice', 4)
    const lost = sample()
    const unresolved = order.approval.read()
    assert.equal(lost.cash, 20 - 2 * price)
    assert.deepEqual(lost.owner, { ...accepted.owner, status: 'unknown' })
    assert.equal(lost.owner.reserved, 8)
    assert.equal(lost.displayedSpend, null)
    assert.equal(order.approval.cancel('Ada'), false)
    assert.equal(order.approval.revoke('Ada'), false)

    Object.assign(order.current, { revision: 4, planRevision: 2, value: 1 })
    shop.counter.poll(1_000_001)
    shop.counter.reconnect()
    assert.deepEqual(sample(), lost)
    assert.equal(order.submit('helper', 'R2').status, 'conflict')
    const helper = host.attach('helper').connection
    const resolve = () => value(helper.call({ ...read, op: 'resolve' }))
    const receipt = resolve()
    const settled = sample()
    assert.deepEqual(resolve(), receipt)
    assert.equal(receipt.status, 'applied')
    assert.deepEqual(order.report().request, {
      id: 'R1',
      caller: 'helper',
      step: 'S1',
      revision: 3,
      plan: 'P2',
    })
    assert.deepEqual(settled.owner, {
      status: 'applied',
      revision: 3,
      requests: 1,
      reserved: 0,
      spent: 2 * price,
    })
    assert.equal(settled.displayedSpend, 20 - settled.cash)
    assert.equal(order.approval.cancel('Ada'), false)
    game.execute()
    assert.deepEqual(sample(), settled)
    assert.deepEqual(shop.counter.outputs, [2])
    const trace = [accepted, lost, settled]
    assert.deepEqual(
      trace.map((r) => [r.status, r.recordRevision]),
      [
        ['accepted', 1],
        ['pending', 2],
        ['applied', 3],
      ],
    )
    return {
      price,
      unresolved,
      trace,
      confirmedAtUs: shop.stamp().timeUs,
      request: order.report().request,
      outputs: shop.counter.outputs,
    }
  } finally {
    game.close()
  }
}

// Equal ApprovalRecords are insufficient to recover the cost at write time.
const discounted = delayed(3)
const regular = delayed(4)
assert.deepEqual(discounted.unresolved, regular.unresolved)
assert.deepEqual(
  [discounted, regular].map((run) => run.trace.at(-1).displayedSpend),
  [6, 8],
)

console.log(
  JSON.stringify({
    cancelBeforeSubmit: stop('before'),
    cancelAfterSubmit: stop('accepted'),
    withdrawThenRestore: stop('withdraw'),
    cancelAfterCommit: stop('applied'),
    reconnect: [deadline(899_999), deadline(900_000)],
    late: [discounted, regular],
  }),
)
