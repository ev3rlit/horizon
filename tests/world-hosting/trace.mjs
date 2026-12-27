import assert from 'node:assert/strict'
import * as engine from '../../dist/core/public.js'
import { cash, stock, items } from '../network-counter.ts'
import { compileShop, policy, seed, hz, ticket, take } from './fixture.mjs'

const { runtime, network, hosting } = engine
const { plan, declaration } = compileShop(engine)
export const steps = 120
export const inputs = [
  [0, 2],
  [30, 1],
  [60, 1],
  [90, 1],
]
const orders = new Map(inputs)
const instant = (step) => Math.round((step * 1e6) / hz)

// Only one factor differs along each axis. All seats are Ada unless noted.
export const cases = [
  { id: 'direct', viewers: 0, polls: 0 },
  { id: 'hosted', viewers: 0, polls: 0 },
  { id: 'idle', viewers: 3, polls: 0 },
  ...[1, 3, 16, 64].map((viewers) => ({ id: viewers + 'x10', viewers, polls: 10 })),
  ...[1, 2, 50].map((polls) => ({ id: '3x' + polls, viewers: 3, polls })),
  { id: 'bo', viewers: 3, polls: 10, peer: 'Bo' },
  { id: 'mixed', viewers: 3, polls: 10, peer: 'alternate' },
  { id: 'full', viewers: 3, polls: 10, full: true },
  { id: 'local', viewers: 3, polls: 10, local: true },
]

export function start(mode) {
  const outputs = []
  const session = runtime.run(declaration, {
    onOutput: ({ output }) => outputs.push([output.time, output.name, output.value]),
  })
  const live = runtime.host(session)
  const [handle] = live.list()
  const room = mode.id === 'direct' ? undefined : take(plan.attach('shop', 'store', session, handle))
  const seats = Array.from({ length: mode.viewers }, (_, i) => {
    const peer = mode.peer === 'alternate' ? (i % 2 ? 'Bo' : 'Ada') : (mode.peer ?? 'Ada')
    const connection = take(room.watch('seat' + i, peer))
    return { peer, connection, view: hosting.spectatorView(connection), after: undefined }
  })
  const target = live.entity(handle, 'Counter'),
    rng = live.entity(handle, 'Draw')
  return {
    outputs,
    seats,
    live,
    handle,
    post(step) {
      const n = orders.get(step)
      if (n) {
        live.post(handle, 'draw', 1, rng)
        live.post(handle, 'purchaseItem', n, target)
      }
    },
    advance() {
      live.step(handle)
    },
    snapshot() {
      return live.snapshot(handle)
    },
    close() {
      try {
        if (!room) return 0
        assert.equal(room.count(), seats.length)
        for (const seat of seats) seat.connection.close()
        const left = room.count()
        take(room.close())
        assert.equal(left, 0)
        assert.equal(runtime.host(session), live)
        return left
      } finally {
        runtime.close(session)
      }
    },
  }
}

function totals(sold) {
  return [8 - sold, 20 - 4 * sold, sold]
}

// Build the independent trace once. Compare quantities with arithmetic
// and the v1 action path; retries must not debit the account twice.
export function reference() {
  const run = start(cases[0])
  const checkpoints = [],
    purchases = []
  let sold = 0
  try {
    for (let step = 0; step < steps; step++) {
      run.post(step)
      checkpoints.push(run.snapshot())
      run.advance()
      if (!orders.has(step)) continue
      sold += orders.get(step)
      const values = [stock, cash, items].map((field) => run.live.read(run.handle, field))
      assert.deepEqual(values, totals(sold))
      const { simulation, inbox } = run.snapshot()
      assert.equal(inbox.length, 0)
      assert.equal(simulation.streams.length, 1)
      purchases.push({
        step: step + 1,
        values,
        draw: run.live.read(run.handle, ticket),
        rng: simulation.streams[0].state,
      })
    }
    checkpoints.push(run.snapshot())
    assert.deepEqual(
      run.outputs,
      inputs.map(([step, n]) => [instant(step) / 1e6, 'supplied', n]),
    )
    assert.equal(new Set(purchases.map((p) => p.rng)).size, inputs.length)
  } finally {
    run.close()
  }
  const control = network.compileNetwork(policy).server('control', { seed })
  try {
    const { session, epoch } = take(control.join('Ada'))
    for (const [i, [step, value]] of inputs.entries()) {
      take(control.advanceToTick(instant(step)))
      take(control.send('draw', 1, 'Draw'))
      const request = { kind: 'act', version: 1, session, epoch, sequence: i + 1, id: 'buy', value }
      const receipt = take(control.exchange('Ada', request))
      assert.ok(receipt.result.ok)
      assert.deepEqual(take(control.exchange('Ada', request)), receipt)
      const row = purchases[i]
      assert.deepEqual(
        [stock, cash, items].map((f) => control.read(f)),
        row.values,
      )
      assert.equal(control.read(ticket), row.draw)
      assert.equal(control.snapshot().streams[0].state, row.rng)
    }
  } finally {
    control.dispose()
  }
  return { checkpoints, purchases, outputs: run.outputs }
}

export function poll(seat, mode) {
  const after = mode.full ? undefined : mode.local ? seat.view.after : seat.after
  const frame = take(seat.connection.poll(after))
  const { session, epoch, cursor } = frame.packet
  if (mode.local) take(seat.view.accept(frame))
  else seat.after = { session, epoch, cursor }
  return frame
}

const names = ['Counter.stock', 'Counter.cash', 'Counter.items']

// No production visibility or projection code is used to calculate expected rows.
function checkFrame(frame, seat, mode, step, index, sold, generation) {
  const { packet, point, state } = frame
  const n = step * mode.polls + index + 1
  const full = mode.full || n === 1
  const changed = index === 0 && orders.has(step - 1)
  const tick = instant(step)
  assert.equal(state, 'live')
  assert.equal(point.steps, step)
  assert.equal(point.positionUs, tick)
  assert.equal(point.generation, generation)
  assert.equal(point.roomId, 'store')
  assert.ok(point.ownerTerm > 0)
  const visible = totals(sold).slice(0, seat.peer === 'Ada' ? 3 : 1)
  const fields =
    full || changed
      ? visible.map((value, i) => ({
          field: names[i],
          value,
          tick,
          ...(full ? { writable: false, linear: false } : {}),
        }))
      : []
  assert.deepEqual(packet, {
    version: 1,
    session: seat.session,
    peer: seat.peer,
    epoch: seat.epoch,
    cursor: n,
    tick,
    processed: 0,
    ...(full ? { kind: 'snapshot' } : { kind: 'delta', base: n - 1 }),
    fields,
  })
  if (mode.local) {
    assert.deepEqual(
      [stock, cash, items].map((field) => seat.view.read(field)),
      [visible[0], visible[1], visible[2]],
    )
  }
}

// Byte counts and immutable-state checks run outside every timed region.
export function verify(mode, control) {
  const run = start(mode)
  let step = 0,
    sold = 0,
    ownerTerm
  const identities = new Set()
  const result = {
    packets: 0,
    snapshots: 0,
    changed: 0,
    empty: 0,
    packetBytes: 0,
    frameBytes: 0,
    normalizedPacketBytes: 0,
    normalizedFrameBytes: 0,
    remaining: 0,
  }
  try {
    for (; step < steps; step++) {
      run.post(step)
      const expected = control.checkpoints[step]
      assert.deepEqual(run.snapshot(), expected)
      for (let i = 0; i < mode.polls; i++)
        for (const seat of run.seats) {
          const frame = poll(seat, mode),
            p = frame.packet
          if (!seat.session) {
            seat.session = p.session
            seat.epoch = p.epoch
            assert.ok(!identities.has(p.session))
            identities.add(p.session)
          }
          ownerTerm ??= frame.point.ownerTerm
          assert.equal(frame.point.ownerTerm, ownerTerm)
          checkFrame(frame, seat, mode, step, i, sold, run.handle.generation)
          const json = JSON.stringify(frame)
          assert.doesNotMatch(json, /unitPrice|ticket|supplied|purchaseItem|"actions"|Draw/)
          if (seat.peer === 'Bo') assert.doesNotMatch(json, /Counter\.(cash|items)/)
          result.packets++
          if (p.kind === 'snapshot') result.snapshots++
          else if (p.fields.length) result.changed++
          else result.empty++
          result.packetBytes += Buffer.byteLength(JSON.stringify(p))
          result.frameBytes += Buffer.byteLength(json)
          // Replay order changes ownerTerm's digit count. Preserve real sizes
          // above and also price each case with the same room ownership term.
          const packet = { ...p, session: 'spectator-1-' + p.epoch }
          result.normalizedPacketBytes += Buffer.byteLength(JSON.stringify(packet))
          result.normalizedFrameBytes += Buffer.byteLength(
            JSON.stringify({ ...frame, packet, point: { ...frame.point, ownerTerm: 1 } }),
          )
        }
      assert.deepEqual(run.snapshot(), expected)
      run.advance()
      sold += orders.get(step) ?? 0
    }
    assert.deepEqual(run.snapshot(), control.checkpoints[steps])
    assert.deepEqual(run.outputs, control.outputs)
    assert.equal(result.packets, steps * mode.viewers * mode.polls)
    return result
  } catch (e) {
    e.message = mode.id + ' at step ' + step + ', packet ' + (result.packets + 1) + ': ' + e.message
    throw e
  } finally {
    result.remaining = run.close()
  }
}
