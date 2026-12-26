// Exercise one action stream with a different publication interval or fanout.
import assert from 'node:assert/strict'
import { ref } from '../../../packages/engine/src/composition'
import { replicate, serverOnly, visibleTo } from '../../../packages/engine/src/network'
import { ok } from '../../../packages/engine/src/result'
import {
  playClient,
  serveRoom,
  startPlayServer,
  type PlayServer,
} from '../../../packages/engine/src/hosting/server'
import { arenaWithPolicy, duel } from '../duel'
import { take } from '../h2-fixed'
import { meteredFetch } from './traffic'
import plan from './plan.json' with { type: 'json' }

const { cases, warmups, rounds } = plan.groups.h4
const [interval, clients] = cases[Number(process.argv[2])]
const x = ref('Walker', 'x'),
  privateField = ref('Ada', 'health')
const policy = {
  ...duel(),
  fields: [replicate(x, serverOnly()), replicate(privateField, serverOnly(), visibleTo('Ada'))],
}
const roomId = 'Lake'
let tick = 0,
  seq = 0,
  atUs = 0,
  peak = 0,
  subscriptions = 0,
  inFlight = 0,
  peakRequests = 0
const group = take(
  arenaWithPolicy('virtual', policy).openGroup([{ type: 'match', roomId, seed: plan.seed }], {
    nowUs: () => atUs,
  }),
)
const room = take(group.room(roomId)),
  owner = serveRoom(room)
const server: PlayServer = take(
  await startPlayServer({
    types: {
      match: () =>
        ok({
          ...owner,
          async poll(...args) {
            peak = Math.max(peak, server.inspect().pending)
            return owner.poll(...args)
          },
        }),
    },
  }),
)
const bytes = Array.from({ length: clients }, () => ({ sent: 0, received: 0 }))
const samples: number[] = []
const motion = [
  [1, 3, 3],
  [1, 2, 5],
  [-1, 3, 2],
  [-1, 2, 0],
]
const check = process.argv.includes('--check')
let rss = 0
try {
  take(await server.create({ type: 'match', requestId: 'create', roomId }))
  const all = await Promise.all(
    bytes.map(async (totals, i) => {
      const key = take(
        await server.assign(
          roomId,
          i === 0
            ? { peer: 'Ada', role: 'player', seat: 'left' }
            : { peer: 'Visitor', role: 'spectator', seat: 'watch' + i },
        ),
      )
      const measure = meteredFetch(totals)
      const client = playClient(server.url, key, async (input, init) => {
        peakRequests = Math.max(peakRequests, ++inFlight)
        try {
          return await measure(input, init)
        } finally {
          inFlight--
        }
      })
      const first = take(await client.connect())
      assert.equal(first.packet.kind, 'snapshot')
      assert.equal(client.read(privateField), i === 0 ? 4 : undefined)
      return client
    }),
  )
  const player = all[0]
  const iterations = check ? 1 : warmups + rounds
  for (let i = 0; i < iterations; i++) {
    if (i === warmups) {
      for (const b of bytes) b.sent = b.received = 0
      peak = peakRequests = 0
    }
    for (const [move, span, end] of motion) {
      const start = performance.now()
      const first = tick + 1,
        order = player.command(++seq, 'move', move)
      const accepted = take(await player.exchange(order, end === 5 ? { field: x, value: 8 } : undefined))
      assert.ok(accepted.kind === 'accepted' && accepted.step === first)
      for (let t = 1; t <= span; t++) {
        atUs = Math.round((++tick * 1e6) / 120)
        take(group.sample({ source: 'virtual', seq: tick, atUs }))
        if (t % interval === 0 || t === span) {
          const frames = await Promise.all(all.map((c) => c.poll().then(take)))
          for (const [j, frame] of frames.entries()) {
            assert.equal(frame.point.steps, tick)
            if (j) {
              assert.ok(frame.packet.fields.every((f) => f.field === 'Walker.x'))
              assert.equal(all[j].read(privateField), undefined)
              assert.equal(all[j].read(x), end - (span - t) * move)
            }
          }
        }
      }
      if (end === 5) assert.equal(player.read(x), 8)
      const reply = take(await player.lookup(order))
      assert.ok(reply.kind === 'final' && reply.status === 'applied' && reply.step === first)
      assert.equal(player.read(x), end)
      if (i >= warmups) samples.push(performance.now() - start)
    }
    rss = Math.max(rss, process.memoryUsage.rss())
    subscriptions = Math.max(subscriptions, room.count())
  }
  const tape = take(room.control.record()).steps
  assert.equal(tape.length, iterations * 10)
  assert.equal(tape.flatMap((s) => s.admissions).filter((a) => a.kind === 'submit').length, seq)
  assert.equal(subscriptions, clients)
  assert.equal(inFlight, 0)
  assert.ok(bytes.every((b) => b.received > 0 && b.sent > 0))
} finally {
  take(await server.shutdown())
  take(group.close())
}
const { alive, ready, rooms, grants, connections, pending, timers } = server.inspect()
assert.deepEqual(
  [alive, ready, rooms, grants, connections, pending, timers, room.count()],
  [false, false, 0, 0, 0, 0, 0, 0],
)
if (check) console.log('H4 projections and prediction agree')
else
  console.log(
    JSON.stringify({
      interval,
      clients,
      samples,
      bytes,
      rssMiB: rss / 2 ** 20,
      peakPending: peak,
      peakRequests,
      subscriptions,
      remaining: room.count(),
      verified: { positions: [3, 5, 2, 0], corrections: rounds, orders: rounds * 4 },
    }),
  )
