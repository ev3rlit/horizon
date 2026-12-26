import assert from 'node:assert/strict'
import * as engine from '../../dist/core/public.js'
import { captureWorld } from '../../dist/core/worlds/capture.js'
import { audience } from '../../dist/core/hosting/spectator.js'
import { linkNetwork } from '../../dist/core/network/link.js'
import { stock, cash, items } from '../network-counter.ts'
import { compileShop, policy, take } from './fixture.mjs'

const { declaration, plan } = compileShop(engine)
const { runtime, hosting } = engine
const columns = [...linkNetwork(policy).fields.values()]

// Both readers see a real purchase commit during encoding. Only the negative
// control switches to a different point when it samples the final field.
function interleave(split) {
  const session = runtime.run(declaration)
  const live = runtime.host(session),
    [handle] = live.list()
  const source = captureWorld(live, handle, [stock, cash, items], () => {})
  let changed = false
  const seats = audience(
    { roomId: 'shop', ownerTerm: 1, generation: handle.generation },
    columns,
    () => {
      const point = source.read()
      const values = point.values.slice()
      Object.defineProperty(values, 2, {
        get() {
          if (!changed) {
            live.step(handle)
            changed = true
          }
          return (split ? source.read() : point).values[2]
        },
      })
      return { ...point, values }
    },
  )
  try {
    const a = take(seats.watch('row', 'Ada'))
    live.post(handle, 'purchaseItem', 2, live.entity(handle, 'Counter'))
    const frame = take(a.poll())
    assert.equal(changed, true)
    assert.equal(frame.point.steps, 0)
    const tuple = frame.packet.fields.map((field) => field.value)
    const next = take(a.poll())
    assert.equal(next.point.steps, 1)
    assert.deepEqual(
      next.packet.fields.map((field) => field.value),
      [6, 12, 2],
    )
    return tuple
  } finally {
    seats.end('closed')
    source.close()
    runtime.close(session)
  }
}

function alternate(turns) {
  const session = runtime.run(declaration)
  const live = runtime.host(session),
    [h] = live.list()
  const room = take(plan.attach('shop', 'counter', session, h))
  try {
    live.post(h, 'draw', 1, live.entity(h, 'Draw'))
    live.post(h, 'purchaseItem', 2, live.entity(h, 'Counter'))
    const queued = live.snapshot(h)
    let prior,
      staleRejections = 0,
      privateLeaks = 0
    for (let turn = 0; turn < turns; turn++) {
      const bo = turn % 2 === 1
      const c = take(room.watch('same', bo ? 'Bo' : 'Ada'))
      const view = hosting.spectatorView(c)
      assert.equal(room.count(), 1)
      if (prior) {
        assert.equal(prior.view.read(cash), undefined)
        assert.equal(prior.view.read(items), undefined)
        assert.equal(prior.view.after, undefined)
        for (const rejection of [
          prior.c.poll(),
          view.accept(prior.delayed),
          prior.view.accept(prior.delayed),
        ]) {
          assert.equal(rejection.ok, false)
          assert.equal(rejection.error.code, 'hosting.stale')
          staleRejections++
        }
        prior.c.close()
      }
      const frame = take(c.poll(prior?.after))
      assert.equal(frame.packet.kind, 'snapshot')
      assert.equal(frame.packet.cursor, 1)
      assert.equal(take(view.accept(frame)), true)
      assert.deepEqual(
        [view.read(stock), view.read(cash), view.read(items)],
        bo ? [8, undefined, undefined] : [8, 20, 0],
      )
      const steady = take(c.poll(view.after))
      assert.equal(steady.packet.kind, 'delta')
      assert.deepEqual(steady.packet.fields, [])
      take(view.accept(steady))
      // Both cursors now have the same number. Reusing the previous seat's
      // address must still force a fresh snapshot, even on the same step.
      const delayed = take(c.poll(prior?.after))
      assert.equal(delayed.packet.kind, 'snapshot')
      assert.deepEqual(delayed.packet.fields, frame.packet.fields)
      if (bo && /cash|items|unitPrice|ticket|actions/.test(JSON.stringify([frame, steady, delayed])))
        privateLeaks++
      assert.equal(privateLeaks, 0, 'Bo received private data at seat change ' + turn)
      prior = { c, view, delayed, after: view.after }
    }
    assert.deepEqual(live.snapshot(h), queued)
    room.revoke('same')
    assert.equal(room.count(), 0)
    take(room.close())
    live.step(h)
    assert.equal(live.read(h, cash), 12)
    assert.equal(staleRejections, (turns - 1) * 3)
    return { turns, staleRejections, remaining: room.count(), privateLeaks }
  } finally {
    take(room.close())
    runtime.close(session)
  }
}

export function checkBoundaries() {
  const trials = 64
  let mixed = 0,
    pinnedMixed = 0
  for (let i = 0; i < trials; i++) {
    const control = interleave(true)
    assert.deepEqual(control, [8, 20, 2])
    if (control[1] !== 20 - control[2] * 4) mixed++
    const pinned = interleave(false)
    assert.deepEqual(pinned, [8, 20, 0])
    if (pinned[1] !== 20 - pinned[2] * 4) pinnedMixed++
  }
  assert.equal(mixed, trials)
  return { trials, controlMixed: mixed, pinnedMixed, alternation: alternate(1024) }
}
