import assert from 'node:assert/strict'
import { runtime } from '../../packages/engine/src/public.js'
import { cases, fields, gamePlan, take } from './host-fixture.js'

export type Action = 'move' | 'board' | 'activate'
export type Response = { tick: number; values: number[]; accepted: number; finalized: number }

/** Only the driver owns this connection. Never expose game handles or hidden fields to a view. */
export function journey() {
  const { room, session } = take(gamePlan('volatile').open('testRoom', 'journey7', { seed: 71 }))
  const host = runtime.host(session),
    [world] = host.list()
  const driver = take(room.commands!.join('driver', 'Ada'))
  const { boardTick, activateTick, ticks } = cases['P3-A']
  const timeline: [Action, number, number[]][] = [
    ['move', 7201, [1, 0, 0, 0]],
    ['board', boardTick, [1, 1, 0, 0]],
    ['activate', activateTick, [1, 1, 1, 1]],
  ]
  let tick = 0,
    seq = 0
  function inspect(): Response {
    const p = take(room.commands!.inspect(driver.scope.participantId))
    return {
      tick,
      values: fields.slice(0, 4).map((f) => Number(host.read(world, f))),
      accepted: p.acceptedThrough,
      finalized: p.finalizedThrough,
    }
  }
  function advance(target: number) {
    while (tick < target) {
      host.step(world, 1)
      tick++
    }
  }
  advance(7200)
  assert.deepEqual(inspect().values, [0, 0, 0, 0])
  return {
    send(action: Action) {
      const [id, next, values] = timeline[seq]
      assert.equal(id, action)
      advance(next - 1)
      const receipt = take(
        driver.exchange({
          kind: 'submit',
          version: 2,
          scope: driver.scope,
          epoch: driver.epoch,
          sequence: ++seq,
          id,
        }),
      )
      assert.equal(receipt.kind, 'accepted')
      advance(next)
      const r = inspect()
      assert.deepEqual(r.values, values)
      assert.equal(r.finalized, seq)
      return r
    },
    finish() {
      advance(ticks)
      const r = inspect()
      assert.deepEqual(r.values, [1, 1, 1, 1])
      assert.equal(r.accepted, 3)
      assert.equal(r.finalized, 3)
      return r
    },
    close() {
      take(room.close())
    },
  }
}
