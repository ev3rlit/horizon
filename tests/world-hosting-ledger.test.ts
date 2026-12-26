import test from 'node:test'
import assert from 'node:assert/strict'
import { CommandLedger } from '../packages/engine/src/hosting/ledger'
import type { CommandFinal, CommandRequest } from '../packages/engine/src/hosting/commands'
import { EngineFault, issue } from '../packages/engine/src/result'

const scope = { roomId: 'store', ownerTerm: 1, generation: 1, session: 'run', participantId: 'Ada' }
function order(sequence: number): CommandRequest {
  return { kind: 'submit', version: 2, scope, epoch: 1, sequence, id: 'buy' }
}
function applied(step: number): CommandFinal {
  return {
    kind: 'final',
    status: 'applied',
    step,
    point: { steps: step, positionUs: step * 100_000 },
    inputUs: (step - 1) * 100_000,
  }
}
const pass = () => ({ order: 1 })
const unexpected = () => assert.fail('must not reach validation or enqueue')
const reject = (code: string) => () => {
  throw new EngineFault(issue(code, { kind: 'rejection' }))
}

test('H1-B: validation and inbox failure leave the next sequence free', () => {
  const log = new CommandLedger(1)
  const q = order(1)
  assert.throws(() => log.submit(order(2), 1, unexpected, unexpected), /network.order/)
  assert.throws(() => log.submit(q, 1, reject('network.authority'), unexpected), /network.authority/)
  assert.throws(() => log.submit(q, 1, pass, reject('hosting.capacity')), /hosting.capacity/)
  assert.deepEqual(log.lookup(q), { kind: 'notAccepted' })
  assert.deepEqual(log.submit(q, 2, pass, pass), { kind: 'accepted', step: 2 })
  assert.throws(() => log.submit({ ...q, value: 1 }, 2, unexpected, unexpected), /network.conflict/)
  assert.throws(
    () => log.submit(order(2), 2, reject('network.argument'), unexpected),
    /network.argument/,
  )
  assert.throws(() => log.submit(order(2), 2, pass, unexpected), /hosting.capacity/)
  assert.deepEqual(log.lookup(order(2)), { kind: 'notAccepted' })
})

test('H1-B: the original request survives reordering and a retry cannot move its assigned step', () => {
  const log = new CommandLedger(1)
  const q = { ...order(1), value: { red: 1, blue: 2 } }
  const copy = { ...q, scope: { ...scope }, value: { blue: 2, red: 1 } }
  const accepted = log.submit(q, 2, pass, pass)
  assert.ok(Object.isFrozen(accepted))
  assert.equal(log.submit(copy, 3, unexpected, unexpected), accepted)
  assert.throws(() => log.lookup({ ...q, epoch: 2 }), /network.conflict/)
  assert.throws(() => log.lookup({ ...q, id: 'sell' }), /network.conflict/)
  log.finish(1, applied(2))
  const result = log.lookup(copy)
  assert.deepEqual(result, applied(2))
  assert.ok(result.kind === 'final' && Object.isFrozen(result) && Object.isFrozen(result.point))
  assert.equal(log.submit(copy, 4, unexpected, unexpected), result)
  assert.throws(() => log.submit({ ...q, value: 4 }, 4, unexpected, unexpected), /network.conflict/)
  assert.deepEqual(accepted, { kind: 'accepted', step: 2 })
})

test('H1-C: only final decisions evict completed history, including rejection and cancellation', () => {
  const log = new CommandLedger(2)
  const point = { steps: 2, positionUs: 200_000 }
  const rejected = {
    kind: 'final',
    step: 2,
    point,
    status: 'rejected',
    code: 'supply.insufficient',
    inputUs: 100_000,
  } as const
  const cancelled = {
    kind: 'final',
    step: 2,
    point,
    status: 'cancelled',
    code: 'hosting.cancelled',
  } as const
  for (const n of [1, 2]) log.submit(order(n), 1, pass, pass)
  for (const n of [1, 2]) log.finish(n, applied(1))
  for (const n of [3, 4]) log.submit(order(n), 2, pass, pass)
  for (const n of [1, 2]) assert.deepEqual(log.lookup(order(n)), applied(1))
  for (const n of [3, 4]) assert.deepEqual(log.lookup(order(n)), { kind: 'accepted', step: 2 })
  log.finish(3, rejected)
  log.finish(4, cancelled)
  assert.deepEqual(log.lookup(order(3)), rejected)
  assert.deepEqual(log.lookup(order(4)), cancelled)
  for (const n of [1, 2]) {
    assert.deepEqual(log.lookup({ ...order(n), value: 99 }), { kind: 'expired' })
    assert.throws(() => log.submit(order(n), 3, unexpected, unexpected), /network.expired/)
  }
  assert.deepEqual(log.lookup(order(5)), { kind: 'notAccepted' })
})

test('H1-D: a failed step leaves its whole pending suffix unknown and earlier decisions intact', () => {
  const log = new CommandLedger(2)
  log.submit(order(1), 1, pass, pass)
  log.finish(1, applied(1))
  for (const n of [2, 3]) log.submit(order(n), 2, pass, pass)
  assert.throws(() => log.finish(3, applied(2)), /hosting.commandOrder/)
  assert.throws(() => log.finish(2, applied(3)), /hosting.commandOrder/)
  log.halt()
  assert.throws(() => log.finish(2, applied(2)), /hosting.commandOrder/)
  assert.deepEqual(log.lookup(order(1)), applied(1))
  for (const n of [2, 3]) assert.deepEqual(log.lookup(order(n)), { kind: 'unknown' })
  assert.deepEqual(log.lookup(order(4)), { kind: 'notAccepted' })
  for (const n of [1, 2, 4]) {
    assert.throws(() => log.submit(order(n), 3, unexpected, unexpected), /hosting.halted/)
  }
})
