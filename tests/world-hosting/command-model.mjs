// Build core first. Run with node --import tsx tests/world-hosting/command-model.mjs
import assert from 'node:assert/strict'
import { buy, lookup, shop } from './command-fixture.mjs'
import { hz, seed, take } from './fixture.mjs'

// Generate the whole schedule before opening any room. Every combination sees
// the same operations even if capacities or diagnostic queries change.
let state = seed
function pick(n) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return Math.floor((state / 2 ** 32) * n)
}
const actions = [
  'step',
  'step',
  'step',
  'replace',
  'replace',
  'reconnect',
  'history',
  'forget',
  'invalid',
  'gap',
]
const schedule = Array.from({ length: 512 }, () => ({
  seat: pick(2),
  action: actions[pick(16)] ?? 'submit',
  amount: pick(3) + 1,
}))
const time = (n) => Math.round((n * 1e6) / hz)

function play(history, capacity) {
  const room = shop({ history, capacity })()
  const { host } = room
  const totals = {
    admitted: 0,
    applied: 0,
    rejected: 0,
    cancelled: 0,
    full: 0,
    replaced: 0,
    forgotten: 0,
    lookups: 0,
    expired: 0,
  }
  const seats = ['left', 'right']
  const occupant = (client) => ({
    client,
    id: client.scope.participantId,
    active: true,
    orders: [],
    closed: 0,
  })
  const players = [occupant(room.ada), occupant(take(host.join('right', 'Ada')))]
  const former = []
  const queue = []
  const outputs = []
  let steps = 0,
    items = 0
  function advance() {
    // The independent model retains all originals. Expiry is only a view of
    // this list. A forgotten, retired buyer still occupies its physical slot.
    for (const { player, order } of queue) {
      const n = order.q.value
      order.status = !player.active ? 'cancelled' : 4 * (items + n) > 20 ? 'rejected' : 'applied'
      if (order.status === 'applied') {
        items += n
        outputs.push([time(steps) / 1e6, 'supplied', n])
      }
      totals[order.status]++
      player.closed++
    }
    queue.length = 0
    steps++
    room.step()
  }
  function renew(p) {
    const old = p.client
    p.client = take(p.active ? host.reconnect(p.id) : host.history(p.id))
    assert.equal(p.client.epoch, old.epoch + 1)
    assert.equal(old.exchange(lookup(old, buy(old))).error.code, 'hosting.stale')
  }
  function forget() {
    const p = former.shift()
    if (!p) return
    take(host.forget(p.id))
    totals.forgotten++
    assert.equal(host.history(p.id).error.code, 'hosting.authority')
    assert.equal(host.inspect(p.id).error.code, 'hosting.authority')
    assert.equal(p.client.exchange(lookup(p.client, buy(p.client))).error.code, 'hosting.stale')
  }
  function apply({ seat, action, amount }) {
    const p = players[seat]
    const q = buy(p.client, p.orders.length + 1, amount)
    if (action === 'step') return advance()
    if (action === 'reconnect') return renew(p)
    if (action === 'history') return former.length && renew(former[0])
    if (action === 'forget') return forget()
    if (action === 'replace') {
      const next = take(host.join(seats[seat], 'Ada'))
      assert.notEqual(next.scope.participantId, p.id)
      assert.equal(next.exchange(lookup(next, q)).error.code, 'hosting.authority')
      p.active = false
      renew(p)
      former.push(p)
      players[seat] = occupant(next)
      totals.replaced++
      if (former.length > 3) forget()
      return
    }
    if (action === 'invalid')
      return assert.equal(p.client.exchange({ ...q, value: 4 }).error.code, 'network.argument')
    if (action === 'gap')
      return assert.equal(
        p.client.exchange({ ...q, sequence: q.sequence + 1 }).error.code,
        'network.order',
      )
    const result = p.client.exchange(q)
    if (queue.length === capacity || p.orders.length - p.closed === history) {
      assert.equal(result.error.code, 'hosting.capacity')
      totals.full++
      return
    }
    const accepted = take(result)
    assert.equal(accepted.kind, 'accepted')
    assert.deepEqual(take(p.client.exchange(structuredClone(q))), accepted)
    const order = { q, step: steps + 1, order: queue.length + 1 }
    p.orders.push(order)
    queue.push({ player: p, order })
    totals.admitted++
  }
  function check() {
    assert.deepEqual(room.state(), [8 - items, 20 - 4 * items, items])
    assert.equal(room.pending(), queue.length)
    assert.deepEqual(room.outputs, outputs)
    for (const { client, id, orders, closed } of [...players, ...former]) {
      const offset = Math.max(0, closed - history)
      const retained = orders
        .slice(offset)
        .map(({ q, step, order }) => ({ sequence: q.sequence, step, order }))
      assert.deepEqual(take(host.inspect(id)), {
        acceptedThrough: orders.length,
        finalizedThrough: closed,
        retained,
        halted: false,
      })
      const find = (q) => client.exchange(lookup(client, q))
      assert.equal(take(find(buy(client, orders.length + 1))).kind, 'notAccepted')
      for (const { q, step, status } of orders.slice(Math.max(0, offset - 1))) {
        const response = take(find(q))
        totals.lookups++
        if (q.sequence <= offset) {
          assert.equal(response.kind, 'expired')
          totals.expired++
          continue
        }
        assert.equal(response.sequence, q.sequence)
        assert.equal(response.epoch, client.epoch)
        assert.equal(response.requestEpoch, q.epoch)
        assert.equal(response.kind, status ? 'final' : 'accepted')
        assert.equal(response.step, step)
        assert.equal(response.status, status)
        assert.equal(find({ ...q, value: 4 }).error.code, 'network.conflict')
        if (status) {
          assert.deepEqual(response.point, { steps: step, positionUs: time(step) })
          if (status === 'cancelled') assert.equal('inputUs' in response, false)
          else assert.equal(response.inputUs, time(step - 1))
          if (status === 'rejected') assert.equal(response.code, 'supply.insufficient')
        }
      }
    }
  }
  let index = 0
  try {
    for (const event of schedule) {
      apply(event)
      check()
      index++
    }
    advance()
    check()
    assert.equal(totals.admitted, totals.applied + totals.cancelled + totals.rejected)
    return { history, capacity, steps, ...totals }
  } catch (error) {
    console.error({ history, capacity, seed, index, event: schedule[index] ?? 'last step' })
    throw error
  } finally {
    room.close()
  }
}
const results = []
for (const w of [1, 2, 5]) for (const c of [1, 3, 6]) results.push(play(w, c))
console.log(JSON.stringify({ seed, hz, operations: schedule.length, results }))
