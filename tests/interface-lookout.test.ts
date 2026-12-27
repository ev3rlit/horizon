import assert from 'node:assert/strict'
import test from 'node:test'
import { openLookout } from '../examples/interface-intent/lookout-owner.js'

test('P5-D · changing audience fences the prior HUD, its waiting CLI read and an unused approval', async (t) => {
  const game = openLookout()
  t.after(game.close)
  const { client, terminal, mission } = game
  const first = client.read(false).comparison!
  assert.equal(first.allowed, true)
  const delayed = terminal.prepare({ op: 'read', id: first.id })
  const frames: number[][] = []
  const stop = client.onInvalidate(() => frames.push(client.read(false).units.map((unit) => unit.hp)))
  assert.equal(mission.approve(), true)
  client.observeOnly()
  stop()
  assert.deepEqual(frames, [[10, 100]])
  assert.equal(mission.host.read().revoked, true)
  assert.equal(delayed().ok, false)
  assert.equal(client.read(true).comparison, undefined)
  assert.equal(await client.execute(first.basis), false)
  assert.equal(await mission.apply(), 'rejected')
  assert.equal(mission.host.read().requests, 0)
  assert.deepEqual(mission.state().events, [])
})

test('P5-D · a switch during settlement hides the reply, preserves one real charge and completes revocation', async (t) => {
  const game = openLookout()
  t.after(game.close)
  const { client, mission } = game
  const first = client.read(true).comparison!
  const result = client.execute(first.basis)
  const repeated = client.execute(first.basis)
  assert.equal(mission.state().hp, 80)
  client.observeOnly()
  assert.equal(client.read(false).comparison, undefined)
  assert.deepEqual(await Promise.all([result, repeated]), [false, false])
  const { revoked, spent, requests } = mission.host.read()
  assert.deepEqual(
    { revoked, spent, requests },
    { revoked: true, spent: { potions: 1, mana: 0 }, requests: 1 },
  )
  assert.deepEqual(mission.state().events, ['consumed', 'healed'])
  assert.equal(await client.execute(first.basis), false)
})
