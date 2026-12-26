import assert from 'node:assert/strict'
import test from 'node:test'
import { playClient, serveRoom, startPlayServer } from '../packages/engine/src/hosting/server'
import { ok } from '../packages/engine/src/result'
import { ref } from '../packages/engine/src/composition'
import { stock, cash, items } from './network-counter'
import { shops, take } from './world-hosting/h2-fixed'
import { arena, arenaWithPolicy, duel } from './world-hosting/duel'
import { hz, linear, replicate, serverOnly, visibleTo } from '../packages/engine/src/network'
import { bootShop } from './world-hosting/server'

test('H4-B/C · the latest receipt and both raw HTTP views supersede two predictions', async () => {
  // Inspect the child server's wire data before the client decodes or filters it.
  const seen: string[] = []
  const host = await bootShop(':memory:', undefined, async (url, init) => {
    const response = await fetch(url, init)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    seen.push(await response.clone().text())
    return response
  })
  const { ada, bo } = host
  try {
    take(await ada.connect())
    take(await bo.connect())
    const welcome = JSON.parse(seen.at(-1)!).value
    assert.deepEqual(Object.keys(welcome).sort(), ['connection', 'frame', 'peer', 'role', 'seat'])
    const { session, epoch } = welcome.frame.packet
    assert.deepEqual(welcome.frame.packet.fields, [
      { field: 'Counter.stock', tick: 0, value: 8, linear: false, writable: false },
    ])
    const first = ada.command(1, 'buy', 1)
    const second = ada.command(2, 'buy', 2)
    take(await ada.exchange(first, { field: stock, value: 7 }))
    assert.equal(take(await ada.lookup(second)).kind, 'notAccepted')
    assert.equal(ada.read(stock), 7)
    await host.inspect(true)
    take(await ada.exchange(second, { field: stock, value: 8 }))
    assert.equal(take(await ada.lookup(second)).kind, 'accepted')
    assert.equal(ada.read(stock), 8)
    const ledger = await host.inspect(true)
    assert.deepEqual(
      ledger.deliveries.map((row) => row.slice(1)),
      [
        [0, 1],
        [0, 2],
      ],
    )
    // A lost first receipt cannot let prediction 1 resurface after receipt 2.
    const final = take(await ada.lookup(second))
    assert.ok(final.kind === 'final' && final.status === 'applied' && final.step === 2)
    assert.equal(ada.read(stock), 8)
    take(await ada.poll())
    const buyer = JSON.parse(seen.at(-1)!).value.packet
    assert.deepEqual(
      buyer.fields.map(({ field, value }: { field: string; value: number }) => [field, value]),
      [
        ['Counter.stock', 5],
        ['Counter.cash', 8],
        ['Counter.items', 3],
      ],
    )
    take(await bo.poll())
    assert.deepEqual(JSON.parse(seen.at(-1)!), {
      ok: true,
      value: {
        point: { roomId: 'North', ownerTerm: 1, generation: 1, steps: 2, positionUs: 16667 },
        state: 'live',
        packet: {
          version: 1,
          peer: 'Bo',
          session,
          epoch,
          tick: 16667,
          cursor: 2,
          processed: 0,
          kind: 'delta',
          base: 1,
          fields: [{ field: 'Counter.stock', value: 5, tick: 16667 }],
        },
      },
    })
    assert.deepEqual([bo.read(stock), bo.read(cash), bo.read(items)], [5, undefined, undefined])
    assert.deepEqual([ada.read(stock), ada.read(cash), ada.read(items)], [5, 8, 3])
    assert.deepEqual(await host.inspect(), ledger)
  } finally {
    await host.close()
  }
})

test('H4-B · a later rejection proves the earlier verdict but never clears pending input', async () => {
  let now = 0
  const group = shops('virtual', { nowUs: () => now }, ['North'])
  const room = take(group.room('North'))
  const server = take(await startPlayServer({ types: { store: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ type: 'store', roomId: 'North', requestId: 'first' }))
    const ada = playClient(
      server.url,
      take(await server.assign('North', { role: 'player', peer: 'Ada', seat: 'customer' })),
    )
    take(await ada.connect())
    const q1 = ada.command(1, 'buy', 3),
      q2 = ada.command(2, 'buy', 3),
      q3 = ada.command(3, 'buy', 1)
    take(await ada.exchange(q1, { field: stock, value: 7 }))
    now = 8333
    take(group.sample({ seq: 1, atUs: now, source: 'virtual' }))
    take(await ada.exchange(q2, { field: cash, value: 0 }))
    assert.equal(take(await ada.lookup(q2)).kind, 'accepted')
    now = 16667
    take(group.sample({ seq: 2, atUs: now, source: 'virtual' }))
    take(await ada.poll())
    assert.deepEqual([ada.read(stock), ada.read(cash)], [7, 0])
    take(await ada.exchange(q3, { field: items, value: 4 }))
    const reject = take(await ada.lookup(q2))
    assert.ok(
      reject.kind === 'final' && reject.status === 'rejected' && reject.code === 'supply.insufficient',
    )
    assert.deepEqual([ada.read(stock), ada.read(cash), ada.read(items)], [5, 8, 4])
    assert.equal(take(await ada.lookup(q3)).kind, 'accepted')
    now = 25000
    take(group.sample({ seq: 3, atUs: now, source: 'virtual' }))
    take(await ada.lookup(q3))
    take(await ada.poll())
    assert.deepEqual([ada.read(stock), ada.read(cash), ada.read(items)], [4, 4, 4])
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
})

test('H4-B · expiration confirms consumption without claiming an action outcome', async () => {
  let now = 0
  const group = take(
    arena('virtual').openGroup([{ type: 'match', roomId: 'Match', seed: 71 }], { nowUs: () => now }),
  )
  const room = take(group.room('Match'))
  const server = take(await startPlayServer({ types: { match: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ type: 'match', roomId: 'Match', requestId: 'duel' }))
    const token = take(await server.assign('Match', { peer: 'Ada', role: 'player', seat: 'left' }))
    const ada = playClient(server.url, token)
    take(await ada.connect())
    const x = ref('Walker', 'x')
    const first = ada.command(1, 'move', 1)
    // The duel retains eight verdicts. Do not look up a later receipt.
    for (let seq = 1; seq <= 9; seq++) {
      const submitted = seq === 1 ? first : ada.command(seq, 'move', 1)
      const reply = take(await ada.exchange(submitted, seq === 1 ? { field: x, value: 8 } : undefined))
      assert.ok(reply.kind === 'accepted' && reply.step === seq)
      now = Math.round((seq * 1e6) / 120)
      take(group.sample({ seq, atUs: now, source: 'virtual' }))
    }
    const frame = take(await ada.poll())
    assert.equal(frame.packet.fields.find((f) => f.field === 'Walker.x')?.value, 9)
    assert.equal(ada.read(x), 8)
    assert.equal(take(await ada.lookup(first)).kind, 'expired')
    assert.equal(ada.read(x), 9)
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
})

test('H4-B · an empty rate-limited delta does not confirm the predicted field', async () => {
  let now = 0
  const x = ref('Walker', 'x')
  const policy = {
    ...duel(),
    fields: [
      replicate(x, serverOnly(), hz(10), linear()),
      replicate(ref('Bo', 'health'), serverOnly(), visibleTo('Bo')),
    ],
  }
  const group = take(
    arenaWithPolicy('virtual', policy).openGroup([{ type: 'match', roomId: 'Match', seed: 71 }], {
      nowUs: () => now,
    }),
  )
  const room = take(group.room('Match'))
  const server = take(await startPlayServer({ types: { match: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ type: 'match', roomId: 'Match', requestId: 'duel' }))
    const token = take(await server.assign('Match', { peer: 'Ada', role: 'player', seat: 'left' }))
    const polls: unknown[] = []
    const ada = playClient(server.url, token, async (url, init) => {
      const response = await fetch(url, init)
      const message = JSON.parse(String(init?.body))
      if (message.kind === 'poll') {
        const { packet } = JSON.parse(await response.clone().text()).value
        polls.push([!!message.after, packet.kind, packet.fields])
      }
      return response
    })
    take(await ada.connect())
    const move = ada.command(1, 'move', 1)
    take(await ada.exchange(move, { field: x, value: 8 }))
    const tick = (seq: number, atUs: number) => {
      now = atUs
      take(group.sample({ source: 'virtual', seq, atUs }))
    }
    tick(1, 8333)
    take(await ada.poll())
    assert.equal(ada.read(x), 8)
    assert.equal(take(await ada.lookup(move)).kind, 'final')
    assert.equal(ada.read(x), 1)
    // The held movement continues but ordinary 10 Hz polling must not accelerate.
    tick(2, 16667)
    take(await ada.poll())
    assert.equal(ada.read(x), 1)
    tick(3, 108333)
    take(await ada.poll())
    assert.equal(ada.read(x), 3)
    assert.deepEqual(polls, [
      [true, 'delta', []],
      [false, 'snapshot', [{ field: 'Walker.x', tick: 8333, value: 1, linear: true, writable: false }]],
      [true, 'delta', []],
      [true, 'delta', [{ field: 'Walker.x', tick: 108333, value: 3 }]],
    ])
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
})

test('H4-B/H6-D · real HTTP inputs match the H2 simultaneous duel and seat deadline', async () => {
  let now = 0
  const events: unknown[] = []
  const group = take(
    arena('virtual', false, [8, 10]).openGroup([{ type: 'match', roomId: 'Match', seed: 71 }], {
      nowUs: () => now,
      onOutput: ({ output: o }) => events.push([Math.round(o.time * 1e6), o.name, o.value]),
    }),
  )
  const room = take(group.room('Match'))
  const server = take(await startPlayServer({ types: { match: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ type: 'match', roomId: 'Match', requestId: 'duel' }))
    const left = take(await server.assign('Match', { peer: 'Ada', role: 'player', seat: 'left' }))
    const bot = playClient(server.url, left)
    const bo = playClient(
      server.url,
      take(await server.assign('Match', { peer: 'Bo', role: 'player', seat: 'right' })),
    )
    take(await bot.connect())
    take(await bo.connect())
    const denied = await bot.exchange(bot.command(1, 'fireBo'))
    assert.ok(!denied.ok && denied.error.code === 'network.authority')
    for (const kind of ['sample', 'StepBatch', 'ResetBatch']) {
      const res = await fetch(server.url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + left, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 2, kind }),
      })
      assert.deepEqual(await res.json(), { ok: false, code: 'hosting.unsupported' })
    }
    const a = bot.command(1, 'fireAda'),
      b = bo.command(1, 'fireBo')
    const early = bot.command(2, 'fireAda'),
      ready = bot.command(3, 'fireAda')
    // Reserve the first two shots in reverse seat order. Exactly at the boundary, the next tick wins.
    take(await bo.exchange(b))
    take(await bot.exchange(a))
    now = 249999
    take(await bot.exchange(early))
    now = 250000
    take(await bot.exchange(ready))
    now = 258333
    take(group.sample({ seq: 1, atUs: now, source: 'virtual' }))
    const receipts = await Promise.all([
      bot.lookup(a),
      bo.lookup(b),
      bot.lookup(early),
      bot.lookup(ready),
    ])
    assert.deepEqual(
      receipts.map((r) => {
        const result = take(r)
        assert.ok(result.kind === 'final' && result.status !== 'cancelled')
        return [result.step, result.inputUs, result.status === 'applied' ? 'hit' : result.code]
      }),
      [
        [1, 0, 'hit'],
        [1, 0, 'hit'],
        [30, 241667, 'ability.cooldown'],
        [31, 250000, 'hit'],
      ],
    )
    assert.deepEqual(events, [
      [0, 'contact', 4],
      [0, 'contact', 2],
      [250000, 'ready', 250000],
      [250000, 'ready', 250000],
      [250000, 'contact', 0],
    ])
    now = 400000
    take(group.sample({ seq: 2, atUs: now, source: 'virtual' }))
    assert.equal(take(await bot.poll()).point.steps, 48)
    assert.deepEqual([bot.read(ref('Ada', 'energy')), bot.read(ref('Bo', 'health'))], [1, 0])
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
})
