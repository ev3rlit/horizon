// P3-C baseline. One real account, two independent approval hosts.
// The shared ceiling is an external assertion from P3, not an option in ApprovalPolicy.
import assert from 'node:assert/strict'
import { createApprovalHost } from 'everlight-engine/interface'
import { openCounter, outcome, value } from '../../examples/interface-intent/shop-network.ts'

const limit = 8
function race(first, second, goal, stop) {
  const counter = openCounter()
  try {
    value(counter.host.send('reprice', 3, 'Counter'))
    function plan(id) {
      const binding = {
        intent: 'supply',
        revision: 3,
        plan: id,
        planRevision: 1,
        step: 'buy2',
        scope: counter.host.session,
        generation: 4,
        clock: 'shop',
        actor: 'Ada',
        delegate: 'helper',
        target: 'Counter',
        action: 'buy',
        value: 2,
        effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'],
      }
      const host = createApprovalHost({
        owner: 'Ada',
        binding,
        limits: { coin: limit },
        expiresUs: 900_000,
        inspect: () => ({
          binding,
          allowed: counter.ada.actions().some((a) => a.id === binding.action),
          satisfied: counter.state().items >= goal,
          timeUs: counter.host.tick,
          cost: { coin: binding.value * counter.unitPrice() },
        }),
      })
      assert.ok(host.approve('Ada'))
      const request = 'R' + id
      return {
        host,
        submit: (key = request) => host.submit(binding.delegate, key, binding),
        commit: () =>
          host.commit(request, () => ({ status: outcome(counter.order(binding.value).receipt) })),
      }
    }

    const plans = { A: plan('A'), B: plan('B') }
    const trace = []
    function snapshot(event, reserved, spent) {
      const records = Object.values(plans).map((p) => p.host.read())
      const sum = (key) => records.reduce((n, r) => n + r[key].coin, 0)
      assert.deepEqual([sum('reserved'), sum('spent')], [reserved, spent])
      for (const r of records) assert.ok(r.reserved.coin + r.spent.coin <= limit)
      const { cash, items, stock } = counter.state()
      assert.equal(20 - cash, spent)
      assert.equal(items, spent / 3)
      assert.equal(stock, 8 - items)
      trace.push({ event, A: records[0].status, B: records[1].status, reserved, spent, cash })
    }
    const one = plans[first],
      two = plans[second]
    const accepted = one.submit()
    assert.equal(accepted.status, 'accepted')
    assert.deepEqual(one.submit(), accepted)
    assert.equal(one.submit('R' + second).status, 'conflict')
    assert.deepEqual(one.host.read(), accepted)
    snapshot('submit ' + first, 6, 0)
    assert.equal(two.submit().status, 'accepted')
    snapshot('submit ' + second, 12, 0)
    const firstExcess = trace.find((row) => row.reserved + row.spent > limit)
    assert.equal(firstExcess.event, 'submit ' + second)
    if (stop) {
      assert.ok(one.host[stop]('Ada'))
      assert.equal(one.host.read().requests, 1)
      assert.equal(one.commit().status, 'cancelled')
      snapshot(stop + ' ' + first, 6, 0)
    } else {
      assert.equal(one.commit().status, 'applied')
      snapshot('commit ' + first, 6, 6)
    }
    const both = !stop && goal === 4
    const last = two.commit()
    assert.equal(last.status, both || stop ? 'applied' : 'rejected')
    assert.deepEqual(two.commit(), last)
    snapshot('commit ' + second, 0, both ? 12 : 6)
    assert.deepEqual(counter.outputs, both ? [2, 2] : [2])
    return { goal, firstExcess: firstExcess.event, trace, outputs: counter.outputs }
  } finally {
    counter.close()
  }
}
console.log(
  JSON.stringify({
    limit,
    ab: race('A', 'B', 4),
    ba: race('B', 'A', 4),
    goalMet: race('A', 'B', 2),
    revoke: race('A', 'B', 4, 'revoke'),
    cancel: race('B', 'A', 4, 'cancel'),
  }),
)
