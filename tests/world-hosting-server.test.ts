import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import {
  playClient,
  serveRoom,
  startPlayServer,
  type PlayServer,
  type ServerRoom,
} from '../packages/engine/src/hosting/server'
import { err, issue, ok, type Result } from '../packages/engine/src/result'
import { ref } from '../packages/engine/src/composition'
import { cash, items, stock } from './network-counter'
import { arena } from './world-hosting/duel'
import { shops, take } from './world-hosting/h2-fixed'
import { chooseShot } from './world-hosting/training/controller'

const customer = { peer: 'Ada', seat: 'customer', role: 'player' } as const
const spectator = { peer: 'Bo', seat: 'audience', role: 'spectator' } as const
const north = { requestId: 'first', roomId: 'North', type: 'store' }
const south = { requestId: 'second', roomId: 'South', type: 'store' }
const ended = { alive: false, ready: false, rooms: 0, grants: 0, connections: 0, pending: 0, timers: 0 }
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { resolve, promise }
}
function failed(result: Result<unknown>, code: string) {
  assert.equal(result.ok ? undefined : result.error.code, code)
}
async function post(server: PlayServer, token: string, message: unknown) {
  const response = await fetch(server.url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(message),
  })
  return await response.json()
}

test('H4-A/B · one assignment, two rooms, a v2 private receipt and projected public HTTP frames', async () => {
  let now = 0
  const events: number[] = []
  const group = shops('virtual', {
    nowUs: () => now,
    onOutput: ({ output }) => events.push(Number(output.value)),
  })
  let starts = 0
  const server = take(
    await startPlayServer({
      types: {
        store(id) {
          starts++
          return ok(serveRoom(take(group.room(id))))
        },
      },
      maxRequestBytes: 1024,
    }),
  )
  try {
    assert.deepEqual(server.inspect(), { ...ended, alive: true, ready: true })
    assert.deepEqual(
      (await Promise.all([server.create(north), server.create(north), server.create(south)])).map(take),
      [north, north, south],
    )
    failed(await server.create({ ...north, roomId: 'West' }), 'hosting.conflict')
    failed(await server.create({ ...north, requestId: 'third' }), 'hosting.conflict')
    failed(
      await server.create({ requestId: 'none', roomId: 'West', type: 'invalid' }),
      'hosting.unsupported',
    )
    assert.equal(starts, 2)
    const adaKey = take(await server.assign('North', customer))
    const boKey = take(await server.assign('North', spectator))
    const ada = playClient(server.url, adaKey),
      bo = playClient(server.url, boKey)
    for (const input of [
      { version: 1, kind: 'connect' },
      { version: 2, kind: 'connect', peer: 'Ada' },
      { version: 2, kind: 'create' },
      { version: 2, kind: 'reset' },
    ])
      assert.deepEqual(await post(server, boKey, input), { ok: false, code: 'hosting.unsupported' })
    assert.deepEqual(await post(server, 'fake', { version: 2, kind: 'connect' }), {
      ok: false,
      code: 'hosting.authority',
    })
    assert.deepEqual(
      await post(server, adaKey, { version: 2, kind: 'connect', padding: 'x'.repeat(1500) }),
      { ok: false, code: 'hosting.capacity' },
    )
    assert.equal(server.inspect().connections, 0)
    take(await ada.connect())
    const first = take(await bo.connect())
    assert.deepEqual(
      first.packet.fields.map((f) => f.field),
      ['Counter.stock'],
    )
    assert.equal(first.packet.kind, 'snapshot')
    assert.equal(ada.read(cash), 20)
    assert.equal(bo.read(cash), undefined)
    const order = ada.command(1, 'buy', 2)
    failed(await ada.exchange(ada.command(1, 'remove')), 'network.authority')
    assert.equal(take(await ada.exchange(order)).kind, 'accepted')
    assert.equal(take(await ada.exchange(order)).kind, 'accepted')
    assert.equal(take(await ada.lookup(order)).kind, 'accepted')
    assert.equal(ada.read(cash), 20)
    now = 8333
    take(group.sample({ source: 'virtual', atUs: now, seq: 1 }))
    const reply = take(await ada.lookup(order))
    assert.ok(reply.kind === 'final' && reply.status === 'applied')
    assert.equal(reply.point.positionUs, 8333)
    take(await ada.poll())
    assert.deepEqual([ada.read(stock), ada.read(cash), ada.read(items)], [6, 12, 2])
    const delta = take(await bo.poll())
    assert.equal(delta.packet.kind, 'delta')
    assert.equal(bo.read(stock), 6)
    const full = take(await bo.poll({ session: 'missing', epoch: 1, cursor: 678 }))
    assert.equal(full.packet.kind, 'snapshot')
    assert.doesNotMatch(
      JSON.stringify([first, delta, full]),
      /cash|items|unitPrice|internal|participantId/,
    )
    assert.deepEqual(events, [2])
    assert.equal(take(take(group.room('South')).control.record()).steps.length, 1)
    take(await bo.leave())
    assert.equal(take(group.room('North')).count(), 1)
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
  assert.deepEqual(server.inspect(), ended)
})

test('H4-B · predictions wait for a final verdict and its published step in either order', async () => {
  let now = 0
  const group = arena('virtual').openGroup([{ type: 'match', roomId: 'Lake', seed: 71 }], {
    nowUs: () => now,
  })
  const live = take(group),
    room = take(live.room('Lake'))
  const server = take(await startPlayServer({ types: { match: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ requestId: 'duel', type: 'match', roomId: 'Lake' }))
    const ada = playClient(server.url, take(await server.assign('Lake', { ...customer, seat: 'left' })))
    take(await ada.connect())
    const x = ref('Walker', 'x')
    for (const [n, at] of [
      [1, 25000],
      [2, 41667],
      [3, 66667],
    ]) {
      const order = ada.command(n, 'move', n === 3 ? -1 : 1)
      const accepted = take(await ada.exchange(order, { field: x, value: 8 }))
      assert.equal(accepted.kind, 'accepted')
      assert.equal(ada.read(x), 8)
      now = at
      take(live.sample({ source: 'virtual', seq: n, atUs: at }))
      if (n === 2) {
        take(await ada.poll())
        assert.equal(ada.read(x), 8)
        assert.equal(take(await ada.lookup(order)).kind, 'final')
        assert.equal(ada.read(x), 5)
      } else {
        assert.equal(take(await ada.lookup(order)).kind, 'final')
        assert.equal(ada.read(x), 8)
        take(await ada.poll())
        assert.equal(ada.read(x), n === 1 ? 3 : 2)
      }
    }
    const rows = take(room.control.record()).steps
    assert.equal(rows.flatMap((r) => r.admissions).filter((a) => a.kind === 'submit').length, 3)
  } finally {
    take(await server.shutdown())
    take(live.close())
  }
})

test('H4-B/C · lost HTTP response, renewed epoch, old identity denied and queued private frame discarded', async () => {
  let now = 0
  const events: string[] = []
  const group = shops(
    'virtual',
    { nowUs: () => now, onOutput: ({ output }) => events.push(output.name) },
    ['North'],
  )
  const room = take(group.room('North')),
    owner = serveRoom(room)
  const blocked = deferred(),
    release = deferred()
  let delay = false
  const server = take(
    await startPlayServer({
      types: {
        store: () =>
          ok({
            ...owner,
            async poll(...args) {
              const r = await owner.poll(...args)
              if (delay) {
                blocked.resolve()
                await release.promise
              }
              return r
            },
          }),
      },
    }),
  )
  try {
    take(await server.create(north))
    const credential = take(await server.assign('North', customer))
    let lose = false
    const ada = playClient(server.url, credential, async (url, init) => {
      const result = await fetch(url, init)
      if (lose) {
        await result.text()
        throw Error('dropped HTTP response')
      }
      return result
    })
    take(await ada.connect())
    const order = ada.command(1, 'buy', 2)
    lose = true
    failed(await ada.exchange(order), 'network.transport')
    lose = false
    take(await ada.connect())
    assert.equal(ada.identity!.scope.participantId, order.scope.participantId)
    assert.equal(ada.identity!.epoch, order.epoch + 1)
    assert.equal(take(await ada.lookup(order)).kind, 'accepted')
    now = 8333
    take(group.sample({ source: 'virtual', atUs: now, seq: 1 }))
    assert.equal(take(await ada.lookup(order)).kind, 'final')
    assert.deepEqual(events, ['supplied'])
    delay = true
    const old = ada.poll(null)
    await blocked.promise
    delay = false
    const replacement = take(await server.assign('North', { ...spectator, seat: 'customer' }))
    release.resolve()
    failed(await old, 'hosting.stale')
    assert.equal(ada.read(cash), undefined)
    failed(await ada.connect(), 'hosting.authority')
    const bo = playClient(server.url, replacement)
    const view = take(await bo.connect())
    assert.equal(view.packet.kind, 'snapshot')
    assert.doesNotMatch(JSON.stringify(view), /cash|items|unitPrice|participantId/)
    const newPlayer = playClient(server.url, take(await server.assign('North', customer)))
    take(await newPlayer.connect())
    assert.notEqual(newPlayer.identity!.scope.participantId, order.scope.participantId)
    failed(await newPlayer.lookup(order), 'hosting.authority')
    assert.deepEqual(events, ['supplied'])
  } finally {
    release.resolve()
    take(await server.shutdown())
    take(group.close())
  }
})

test('H4-D · one blocked room does not stall the other, admission closes before shutdown and timeout is explicit', async () => {
  const group = shops('virtual')
  const wait = deferred(),
    entered = deferred()
  const a = serveRoom(take(group.room('North'))),
    b = serveRoom(take(group.room('South')))
  const slow: ServerRoom = {
    ...a,
    async exchange(...args) {
      entered.resolve()
      await wait.promise
      return a.exchange(...args)
    },
  }
  const server = take(await startPlayServer({ types: { store: (id) => ok(id === 'North' ? slow : b) } }))
  try {
    take(await server.create(north))
    take(await server.create(south))
    const player = async (id: string) => {
      const c = playClient(server.url, take(await server.assign(id, customer)))
      take(await c.connect())
      return c
    }
    const ada = await player('North'),
      other = await player('South')
    const aResult = ada.exchange(ada.command(1, 'buy', 2))
    await entered.promise
    const q = other.command(1, 'buy', 2)
    assert.equal(take(await other.exchange(q)).kind, 'accepted')
    take(group.sample({ seq: 1, atUs: 8333, source: 'virtual' }))
    assert.equal(take(await other.lookup(q)).kind, 'final')
    const closing = server.shutdown(10)
    assert.equal(server.inspect().ready, false)
    failed(await server.create({ requestId: 'later', roomId: 'Else', type: 'store' }), 'hosting.closed')
    failed(await closing, 'hosting.timeout')
    wait.resolve()
    failed(await aResult, 'network.transport')
    for (let i = 0; i < 100 && server.inspect().alive; i++) await setImmediate()
    assert.deepEqual(server.inspect(), ended)
  } finally {
    wait.resolve()
    await server.shutdown()
    take(group.close())
  }
})

test('H4-C · private diagnostics cannot reach play clients', async () => {
  const group = shops('virtual')
  const owner = serveRoom(take(group.room('North')))
  const server = take(
    await startPlayServer({
      types: {
        store: () =>
          ok({
            ...owner,
            exchange: () => err(issue('internal.inventory', { context: { secret: 'private' } })),
          }),
      },
    }),
  )
  try {
    take(await server.create(north))
    const ada = playClient(server.url, take(await server.assign('North', customer)))
    take(await ada.connect())
    const result = await ada.exchange(ada.command(1, 'buy', 2))
    failed(result, 'hosting.unavailable')
    assert.doesNotMatch(JSON.stringify(result), /internal|secret|private/)
  } finally {
    take(await server.shutdown())
    take(group.close())
  }
})

test('H6-D · the training controller uses one live seat, cannot advance or reset, and misses its deadline', async () => {
  let now = 0
  const live = take(
    arena('virtual', false, [10, 10]).openGroup([{ type: 'match', roomId: 'Lake', seed: 71 }], {
      nowUs: () => now,
    }),
  )
  const room = take(live.room('Lake'))
  const server = take(await startPlayServer({ types: { match: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create({ requestId: 'duel', roomId: 'Lake', type: 'match' }))
    const token = take(await server.assign('Lake', { ...customer, seat: 'left' }))
    const bot = playClient(server.url, token)
    const first = take(await bot.connect())
    const energy = ref('Ada', 'energy'),
      ready = ref('Ada', 'readyAt')
    assert.equal(chooseShot(bot.read(energy)!, bot.read(ready)!, first.point.positionUs), true)
    failed(await bot.exchange(bot.command(1, 'fireBo')), 'network.authority')
    for (const kind of [
      'advance',
      'sample',
      'reset',
      'OpenSession',
      'StepBatch',
      'ResetBatch',
      'shutdown',
    ]) {
      assert.deepEqual(await post(server, token, { version: 2, kind }), {
        ok: false,
        code: 'hosting.unsupported',
      })
    }
    const shot = bot.command(1, 'fireAda')
    take(await bot.exchange(shot))
    now = 249999
    take(live.sample({ seq: 1, source: 'virtual', atUs: now }))
    const early = bot.command(2, 'fireAda')
    take(await bot.exchange(early))
    now = 250000
    take(live.sample({ seq: 2, source: 'virtual', atUs: now }))
    const rejected = take(await bot.lookup(early))
    assert.ok(rejected.kind === 'final' && rejected.status === 'rejected')
    assert.deepEqual([rejected.inputUs, rejected.code], [241667, 'ability.cooldown'])
    take(await bot.poll())
    assert.equal(chooseShot(bot.read(energy)!, bot.read(ready)!, now), true)
    const next = bot.command(3, 'fireAda')
    take(await bot.exchange(next))
    now = 258333
    take(live.sample({ seq: 3, source: 'virtual', atUs: now }))
    const accepted = take(await bot.lookup(next))
    assert.ok(accepted.kind === 'final' && accepted.status === 'applied')
    assert.equal(accepted.inputUs, 250000)
    take(await bot.poll())
    assert.equal(bot.read(energy), 1)
    now = 400000
    take(live.sample({ seq: 4, source: 'virtual', atUs: now }))
    const tape = take(room.control.record())
    assert.equal(tape.steps.length, 48)
    assert.equal(tape.steps.at(-1)?.positionUs, 400000)
    assert.equal(tape.steps.flatMap((s) => s.admissions).filter((x) => x.kind === 'submit').length, 3)
  } finally {
    take(await server.shutdown())
    take(live.close())
  }
})

test('H4-B · an old accepted reply arriving after the final and projection cannot resurrect a prediction', async () => {
  let now = 0
  const group = shops('virtual', { nowUs: () => now }, ['North'])
  const server = take(
    await startPlayServer({ types: { store: () => ok(serveRoom(take(group.room('North')))) } }),
  )
  const held = deferred(),
    sent = deferred()
  try {
    take(await server.create(north))
    const c = playClient(server.url, take(await server.assign('North', customer)), async (url, init) => {
      const r = await fetch(url, init)
      const message = JSON.parse(String(init?.body))
      if (message.message?.kind === 'submit') {
        sent.resolve()
        await held.promise
      }
      return r
    })
    take(await c.connect())
    const order = c.command(1, 'buy', 2)
    const pending = c.exchange(order, { field: stock, value: 3 })
    await sent.promise
    now = 8333
    take(group.sample({ seq: 1, source: 'virtual', atUs: now }))
    assert.equal(take(await c.lookup(order)).kind, 'final')
    take(await c.poll())
    assert.equal(c.read(stock), 6)
    held.resolve()
    assert.equal(take(await pending).kind, 'accepted')
    assert.equal(c.read(stock), 6)
  } finally {
    held.resolve()
    take(await server.shutdown())
    take(group.close())
  }
})

test(
  'H4-C/D · leave policies retain an epoch, release the seat or hand a fresh ticket to a bot, and shutdown clears timers',
  { timeout: 10000 },
  async () => {
    const group = shops('virtual', {}, ['North'])
    const room = take(group.room('North'))
    const takeover = deferred()
    let botTicket = '',
      calls = 0
    const server = take(
      await startPlayServer({
        types: { store: () => ok(serveRoom(room)) },
        onBot(_room, _seat, _peer, ticket) {
          calls++
          botTicket = ticket
          takeover.resolve()
        },
      }),
    )
    try {
      take(await server.create(north))
      const key = take(await server.assign('North', { ...customer, onLeave: { graceMs: 60000 } }))
      const c = playClient(server.url, key)
      take(await c.connect())
      const original = c.identity!
      take(await c.leave())
      assert.equal(server.inspect().timers, 1)
      take(await c.connect())
      assert.equal(server.inspect().timers, 0)
      assert.equal(c.identity!.scope.participantId, original.scope.participantId)
      assert.equal(c.identity!.epoch, original.epoch + 1)
      const old = playClient(
        server.url,
        take(await server.assign('North', { ...customer, onLeave: { graceMs: 0, bot: 'Ada' } })),
      )
      take(await old.connect())
      const oldId = old.identity!.scope.participantId
      take(await old.leave())
      await takeover.promise
      assert.equal(calls, 1)
      failed(await old.connect(), 'hosting.authority')
      const ai = playClient(server.url, botTicket)
      take(await ai.connect())
      assert.notEqual(ai.identity!.scope.participantId, oldId)
      take(await ai.leave())
      failed(await ai.connect(), 'hosting.authority')
      const pending = playClient(
        server.url,
        take(await server.assign('North', { ...customer, onLeave: { graceMs: 60000, bot: 'Ada' } })),
      )
      take(await pending.connect())
      take(await pending.leave())
      assert.equal(server.inspect().timers, 1)
    } finally {
      take(await server.shutdown())
      take(group.close())
    }
    assert.equal(calls, 1)
    assert.equal(room.count(), 0)
    assert.deepEqual(server.inspect(), ended)
  },
)

test('H4-C · repeated reconnects leave one feed and preserve the single receipt through reassignment', async () => {
  const live = shops('virtual', { nowUs: () => 0 }, ['North'])
  const room = take(live.room('North'))
  const server = take(await startPlayServer({ types: { store: () => ok(serveRoom(room)) } }))
  try {
    take(await server.create(north))
    const c = playClient(server.url, take(await server.assign('North', customer)))
    take(await c.connect())
    const q = c.command(1, 'buy', 2)
    assert.equal(take(await c.exchange(q)).kind, 'accepted')
    for (let i = 0; i < 8; i++) {
      const previous = c.identity!
      if (i === 4) take(live.sample({ source: 'virtual', seq: 1, atUs: 8333 }))
      take(await c.leave())
      assert.equal(room.count(), 0)
      assert.equal(take(await c.connect()).packet.kind, 'snapshot')
      assert.equal(room.count(), 1)
      assert.equal(c.identity!.epoch, previous.epoch + 1)
      assert.equal(c.identity!.scope.participantId, previous.scope.participantId)
      assert.equal(take(await c.lookup(q)).kind, i < 4 ? 'accepted' : 'final')
      assert.equal(c.read(cash), i < 4 ? 20 : 12)
    }
    const view = playClient(
      server.url,
      take(await server.assign('North', { ...spectator, seat: 'customer' })),
    )
    const frame = take(await view.connect())
    assert.deepEqual(
      frame.packet.fields.map((f) => f.field),
      ['Counter.stock'],
    )
    assert.equal(view.read(cash), undefined)
    failed(await c.lookup(q), 'hosting.authority')
    assert.equal(room.count(), 1)
    assert.equal(take(room.control.record()).steps.flatMap((s) => s.outputs).length, 1)
  } finally {
    take(await server.shutdown())
    take(live.close())
  }
  assert.equal(room.count(), 0)
  assert.deepEqual(server.inspect(), ended)
})
