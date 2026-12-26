// Build core first, then node --expose-gc --import tsx tests/world-hosting/command-lifetime.mjs
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { entity, event, fail, when } from '../../dist/core/composition/index.js'
import { network } from '../../dist/core/public.js'
import { buy, lookup, shop } from './command-fixture.mjs'
import { policy, seed, take } from './fixture.mjs'

assert.equal(typeof global.gc, 'function', 'Run with --expose-gc')
const sale = network.network(policy, entity('Gate', when(event('jam'), fail('gate.jam'))))
const rooms = 12
const modes = ['authorized', 'settled', 'waiting', 'halted']
const collections = 6
const samples = []
let failures = 0

// Retain only the room after withdrawal, not the connection or any messages.
// Distinct steps give distinct points, even for rejected purchases.
function observe(open, mode, history, index) {
  const { room, host, ada, post, step, pending } = open({ roomId: mode + index })
  const id = ada.scope.participantId
  const points = []
  for (let i = 1; i <= history + 1; i++) {
    const q = buy(ada, i)
    take(ada.exchange(q))
    step()
    const final = take(ada.exchange(lookup(ada, q)))
    assert.equal(final.kind, 'final')
    points.push(new WeakRef(final.point))
  }
  const expired = points.shift()
  assert.equal(take(ada.exchange(lookup(ada, buy(ada)))).kind, 'expired')
  const fault = mode === 'halted' || mode === 'authorized'
  if (fault) post('jam', 1, 'Gate')
  const tail = buy(ada, history + 2)
  if (mode !== 'settled') take(ada.exchange(tail))
  if (fault) assert.throws(step, /gate.jam/)
  assert.equal(pending(), mode === 'settled' ? 0 : 1)
  if (mode !== 'settled')
    assert.equal(take(ada.exchange(lookup(ada, tail))).kind, fault ? 'unknown' : 'accepted')
  room.revoke('left')
  if (mode !== 'authorized') {
    take(host.forget(id))
    assert.equal(host.inspect(id).error.code, 'hosting.authority')
  }
  return { mode, room, expired, points, scope: new WeakRef(ada.scope) }
}

async function count(held, history, stage) {
  for (let round = 0; round < collections; round++) {
    await setImmediate()
    global.gc()
  }
  const rows = {}
  for (const mode of modes) {
    const alive = { expired: 0, points: 0, scopes: 0 }
    for (const probe of held.filter((p) => p.mode === mode)) {
      if (probe.expired.deref()) alive.expired++
      if (probe.scope.deref()) alive.scopes++
      for (const ref of probe.points) if (ref.deref()) alive.points++
    }
    const expected = stage === 'open' && mode === 'authorized' ? rooms : 0
    failures +=
      alive.expired + Math.abs(alive.points - expected * history) + Math.abs(alive.scopes - expected)
    rows[mode] = alive
  }
  samples.push({ history, stage, rows })
}

for (const history of [1, 8, 64]) {
  const open = shop({ sale, history })
  const held = modes.flatMap((mode) =>
    Array.from({ length: rooms }, (_, i) => observe(open, mode, history, i)),
  )
  await count(held, history, 'open')
  for (const { room } of held) take(room.close())
  await count(held, history, 'closed')
}
console.log(JSON.stringify({ seed, roomsPerMode: rooms, collections, samples, failures }))
if (failures) process.exitCode = 1
