// Build core first, then node --import tsx tests/world-hosting/command-replay.mjs
import assert from 'node:assert/strict'
import { at, emit, entity, fail, seconds, when } from '../../dist/core/composition/index.js'
import { network } from '../../dist/core/public.js'
import { cash, items, stock } from '../network-counter.ts'
import { buy, lookup, shop } from './command-fixture.mjs'
import { hz, policy, seed, take } from './fixture.mjs'

const initial = [8, 20, 0]
const bought = [8 - 2, 20 - 2 * 4, 2]
const supplied = [[0, 'supplied', 2]]
const first = { steps: 1, positionUs: Math.round(1_000_000 / hz) }
const open = shop()
const rounds = 32
const terms = new Set()
const identities = new Set()

// Compare the actual scope and both epochs before using run-local names in the report.
function checkOwner({ roomId, ownerTerm, generation, session, participantId }) {
  assert.equal(roomId, 'store')
  assert.equal(generation, 1)
  assert.ok(ownerTerm > 0 && !terms.has(ownerTerm))
  assert.ok(participantId !== session && !identities.has(participantId) && !identities.has(session))
  terms.add(ownerTerm)
  identities.add(participantId)
  identities.add(session)
}

function view(connection, { roomId, ownerTerm, generation }, point, cursor, values, state = 'live') {
  const frame = take(connection.poll())
  assert.deepEqual(frame.point, { roomId, ownerTerm, generation, ...point })
  assert.equal(frame.state, state)
  const { packet } = frame
  assert.equal(packet.cursor, cursor)
  assert.equal(packet.processed, 0)
  assert.equal(packet.tick, point.positionUs)
  assert.deepEqual(
    packet.fields.map((f) => [f.field, f.value]),
    values.map((value, i) => [['Counter.stock', 'Counter.cash', 'Counter.items'][i], value]),
  )
  return { cursor: packet.cursor, state: frame.state, values: packet.fields.map((f) => f.value) }
}

function direct() {
  const run = open({ direct: true })
  try {
    run.post('purchaseItem', 2)
    run.step()
    assert.deepEqual(run.state(), bought)
    assert.deepEqual(run.outputs, supplied)
    return run.live.snapshot(run.world)
  } finally {
    run.close()
  }
}

function immediate() {
  const outputs = []
  const server = network
    .compileNetwork(policy)
    .server('store', { seed, onEmit: (o) => outputs.push([o.time, o.name, o.value]) })
  try {
    const player = network.replica('Ada')
    take(player.accept(take(server.join('Ada'))))
    const original = take(player.act('buy', 2))
    take(server.exchange('Ada', original)) // lost receipt
    take(player.accept(take(server.join('Ada'))))
    const reply = take(server.exchange('Ada', player.confirm(original)))
    assert.equal(reply.kind, 'confirmation')
    const { tick, result, sequence } = reply.receipt
    assert.equal(result.ok, true)
    assert.deepEqual([tick, sequence, player.processed], [0, 1, 1])
    assert.equal(server.exchange('Ada', original).error.code, 'network.epoch')
    const state = [stock, cash, items].map((f) => server.read(f))
    assert.deepEqual(state, bought)
    assert.deepEqual(outputs, supplied)
    return { tick, sequence, state, outputs }
  } finally {
    server.dispose()
  }
}

function progress(run) {
  const {
    acceptedThrough: A,
    finalizedThrough: F,
    retained,
  } = take(run.host.inspect(run.ada.scope.participantId))
  return {
    A,
    F,
    retained: retained.length,
    pending: run.pending(),
    cash: run.state()[1],
    outputs: run.outputs.length,
  }
}

function replay(drop, snapshot, early = false) {
  const run = open()
  const { ada, host, room, live, world } = run
  const { scope } = ada
  const q = buy(ada)
  const events = []
  let discarded
  function exchange(channel, stage, message, expected) {
    // Each call decodes a fresh client copy. A lost result is never used by the retry.
    const send = () => channel.exchange(structuredClone(message))
    if (drop === stage) {
      send()
      discarded = progress(run)
    }
    const reply = take(send())
    assert.deepEqual(reply, {
      version: 2,
      scope,
      epoch: channel.epoch,
      requestEpoch: 1,
      sequence: 1,
      ...expected,
    })
    events.push(reply.status ?? reply.kind)
    return reply
  }
  try {
    checkOwner(scope)
    const bo = take(room.watch('right', 'Bo'))
    view(bo, scope, { steps: 0, positionUs: 0 }, 1, [8])
    const before = progress(run)
    assert.deepEqual(before, { A: 0, F: 0, retained: 0, pending: 0, cash: 20, outputs: 0 })
    exchange(ada, 'before', lookup(ada, q), { kind: 'notAccepted' })
    const accepted = { kind: 'accepted', step: 1 }
    exchange(ada, 'admission', q, accepted)
    exchange(ada, 'pending', q, accepted)
    const pending = progress(run)
    assert.deepEqual(pending, { A: 1, F: 0, retained: 1, pending: 1, cash: 20, outputs: 0 })
    assert.deepEqual(take(host.inspect(scope.participantId)).retained, [
      { sequence: 1, order: 1, step: 1 },
    ])
    assert.deepEqual(run.state(), initial)
    function reconnect() {
      ada.close()
      const next = take(host.reconnect(scope.participantId))
      assert.deepEqual(next.scope, scope)
      assert.equal(next.epoch, 2)
      assert.equal(ada.exchange(q).error.code, 'hosting.stale')
      assert.equal(next.exchange(q).error.code, 'hosting.stale')
      assert.equal(next.exchange(buy(next)).error.code, 'network.conflict')
      return next
    }
    let next
    if (early) {
      next = reconnect()
      exchange(next, 'resumedPending', lookup(next, q), accepted)
    }
    run.step()
    const applied = { kind: 'final', step: 1, point: first, inputUs: 0, status: 'applied' }
    if (!early) {
      exchange(ada, 'final', q, applied)
      next = reconnect()
    }
    const result = exchange(next, 'reconnected', lookup(next, q), applied)
    const final = progress(run)
    assert.deepEqual(final, { A: 1, F: 1, retained: 1, pending: 0, cash: 12, outputs: 1 })
    assert.deepEqual(run.outputs, supplied)
    assert.deepEqual(run.state(), bought)
    const publicView = view(bo, scope, first, 2, [6])
    const privateView = view(take(room.watch('left', 'Ada')), scope, first, 1, bought)
    assert.deepEqual(live.snapshot(world), snapshot)
    assert.deepEqual(
      discarded,
      {
        before,
        admission: pending,
        pending,
        resumedPending: pending,
        final,
        reconnected: final,
      }[drop],
    )
    return {
      reconnect: early ? 'pending' : 'final',
      drop,
      discarded,
      events,
      pending,
      final,
      inputUs: result.inputUs,
      point: result.point,
      bo: publicView,
      ada: privateView,
      outputs: run.outputs,
    }
  } finally {
    run.close()
  }
}

// The only changed input is the second submission's sequence number. Observe
// divergence at admission, before any purchase is visible in the shop.
function retry(sequence, afterStep) {
  const run = open()
  const { ada } = run
  try {
    checkOwner(ada.scope)
    const q = buy(ada)
    if (afterStep) {
      take(ada.exchange(q))
      run.step()
      ada.exchange(lookup(ada, q))
    } else ada.exchange(q)
    const before = progress(run)
    const reply = take(ada.exchange(buy(ada, sequence)))
    const resubmitted = progress(run)
    if (run.pending()) run.step()
    const final = progress(run)
    assert.equal(final.A, sequence)
    assert.equal(final.F, sequence)
    assert.equal(final.outputs, sequence)
    assert.deepEqual(run.state(), [8 - 2 * sequence, 20 - 8 * sequence, 2 * sequence])
    return { sequence, before, resubmitted, assigned: reply.step, final, outputs: run.outputs }
  } finally {
    run.close()
  }
}

function faultPlan(fault) {
  const sale = network.network(
    policy,
    entity(
      'Gate',
      when(at(seconds(0.01)), emit('paid', 1)),
      ...(fault ? [when(at(seconds(0.02)), fail('gate.jam'))] : []),
    ),
  )
  return shop({ sale, rate: 10 })
}

function settlement(start, { direct = false, fault = true, observer = false }) {
  const run = start({ direct })
  const { live, world, room, ada, host } = run
  const viewer = room && take(room.watch('counter', 'Ada'))
  let payments = 0
  try {
    if (observer)
      live.subscribe(world, () => {
        throw Error('observer fault')
      })
    live.subscribe(world, ({ output }) => {
      if (output.name === 'paid') payments++
    })
    if (direct) run.post('purchaseItem', 2)
    else {
      checkOwner(ada.scope)
      take(ada.exchange(buy(ada)))
    }
    if (fault) assert.throws(run.step, /gate.jam/)
    else run.step()
    const diagnostics = live.diagnostics().filter((d) => d.code === 'world.observer').length
    assert.equal(diagnostics, observer ? 2 : 0)
    const measured = {
      direct,
      fault,
      observer,
      diagnostics,
      internal: run.state(),
      outputs: run.outputs,
    }
    assert.deepEqual(measured.internal, bought)
    if (!direct) {
      const reply = take(ada.exchange(lookup(ada, buy(ada))))
      if (fault) {
        assert.equal(reply.kind, 'unknown')
        assert.equal(ada.exchange(buy(ada)).error.code, 'hosting.halted')
        assert.equal(host.join('other', 'Ada').error.code, 'hosting.halted')
        assert.throws(run.step, /world.transition/)
      } else {
        assert.equal(reply.status, 'applied')
        assert.deepEqual(take(ada.exchange(buy(ada))), reply)
      }
      const back = take(host.reconnect(ada.scope.participantId))
      assert.deepEqual(take(back.exchange(lookup(back, buy(ada)))), { ...reply, epoch: 2 })
      const point = { steps: fault ? 0 : 1, positionUs: fault ? 0 : 100000 }
      const published = view(
        viewer,
        ada.scope,
        point,
        1,
        fault ? initial : bought,
        fault ? 'halted' : 'live',
      )
      assert.equal(take(host.inspect(ada.scope.participantId)).halted, fault)
      const ledger = progress(run)
      assert.equal(ledger.F, fault ? 0 : 1)
      Object.assign(measured, { result: reply.status ?? reply.kind, point, published, ledger })
    }
    const delivered = direct || !fault
    assert.equal(payments, Number(delivered))
    assert.deepEqual(run.outputs, delivered ? [...supplied, [0.01, 'paid', 1]] : [])
    return { ...measured, payments }
  } finally {
    run.close()
  }
}

const failed = faultPlan(true)
const healthy = faultPlan(false)
function trial() {
  const snapshot = direct()
  const v1 = immediate()
  const losses = ['none', 'before', 'admission', 'pending', 'final', 'reconnected'].map((drop) =>
    replay(drop, snapshot),
  )
  for (const drop of ['none', 'resumedPending', 'reconnected']) losses.push(replay(drop, snapshot, true))
  const controls = [false, true].map((afterStep) => {
    const same = retry(1, afterStep)
    const changed = retry(2, afterStep)
    assert.deepEqual(same.before, changed.before)
    assert.equal(same.resubmitted.A, 1)
    assert.equal(changed.resubmitted.A, 2)
    return { lost: afterStep ? 'final' : 'admission', same, changed }
  })
  const settlements = [
    settlement(failed, { direct: true }),
    settlement(failed, {}),
    settlement(healthy, { fault: false }),
    settlement(healthy, { fault: false, observer: true }),
  ]
  return { v1, losses, controls, settlements }
}
const reference = trial()
for (let i = 1; i < rounds; i++)
  assert.deepEqual(trial(), reference, 'Different result at repetition ' + (i + 1))
console.log(
  JSON.stringify({
    seed,
    hz,
    rounds,
    rooms: terms.size,
    roomId: 'store',
    generation: 1,
    revision: null,
    ...reference,
  }),
)
