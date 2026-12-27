import assert from 'node:assert/strict'
import test from 'node:test'
import {
  at,
  component,
  emit,
  entity,
  event,
  fail,
  increment,
  local,
  randomInteger,
  ref,
  seconds,
  sequence,
  set,
  when,
  withValue,
} from '../packages/engine/src/composition'
import { clock, hosting, random, runtime, world } from '../packages/engine/src/public'
import {
  network,
  packetSchema,
  replicate,
  serverOnly,
  type Network,
} from '../packages/engine/src/network'
import { audience } from '../packages/engine/src/hosting/spectator'
import { linkNetwork } from '../packages/engine/src/network/link'
import type { Result } from '../packages/engine/src/result'
import { cash, counter, items, stock } from './network-counter'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function rejected(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected hosting.' + code)
  assert.equal(result.error.code, 'hosting.' + code)
  return result.error
}

function shop(policy: Network = counter(), source = 'manual', hz = 120, origin = 'store') {
  const project = {
    version: 1,
    definitions: [{ id: 'Store', game: policy.game, clock: { source, hz } }],
  }
  const parts = hosting.roomFragment(origin, {
    version: 1,
    rooms: [
      {
        id: 'shop',
        world: 'Store',
        owner: 'worldRuntime',
        driver: { kind: source, source },
        recovery: 'volatile',
        publish: { replication: 'counter', after: 'step' },
      },
    ],
  })
  const plan = take(hosting.compileHosting(parts, project, { counter: policy }))
  return { plan, project }
}

function cursor({ packet }: hosting.SpectatorFrame) {
  const { session, epoch, cursor } = packet
  return { session, epoch, cursor }
}

function expectFields(
  frame: hosting.SpectatorFrame,
  kind: 'snapshot' | 'delta',
  index: number,
  values: number[],
) {
  const { packet: raw } = frame
  for (const value of [frame, frame.point, raw, raw.fields, ...raw.fields])
    assert.ok(Object.isFrozen(value))
  const packet = packetSchema.parse(raw)
  assert.equal(packet.kind, kind)
  assert.equal(packet.cursor, index)
  assert.equal(packet.processed, 0)
  assert.equal(packet.tick, frame.point.positionUs)
  assert.equal('actions' in packet, false)
  if (packet.kind === 'snapshot') assert.ok(packet.fields.every((f) => !f.writable))
  else assert.equal(packet.base, index - 1)
  const names = ['Counter.stock', 'Counter.cash', 'Counter.items']
  assert.deepEqual(
    packet.fields.map((f) => [f.field, f.value]),
    values.map((v, i) => [names[i], v]),
  )
  assert.doesNotMatch(JSON.stringify(frame), /unitPrice|supplied|purchaseItem|buy/)
}

function buy(session: runtime.Session) {
  const live = runtime.host(session),
    handle = live.list()[0]
  live.post(handle, 'purchaseItem', 2, live.entity(handle, 'Counter'))
  live.step(handle)
}

for (const mode of ['owned', 'borrowed']) {
  test(
    'H0-A: ' +
      mode +
      ' starts once with 0, 1 or 3 viewers and never consumes pending input or random draws',
    () => {
      const starts = ref('Gate', 'starts'),
        draw = ref('Gate', 'draw')
      const policy = network(
        entity(
          'Gate',
          component('starts', 0),
          component('draw', 0),
          when(at(seconds(0)), sequence(increment('starts', 1), emit('ready', 1))),
          when(event('roll'), withValue('n', randomInteger(1, 1000000), set('draw', local('n')))),
        ),
        replicate(starts, serverOnly()),
        replicate(draw, serverOnly()),
      )
      const { plan, project } = shop(policy)
      const draws: number[][] = []
      for (const n of [0, 1, 3]) {
        const outputs: string[] = []
        const onOutput = ({ output }: { output: { name: string } }) => outputs.push(output.name)
        const opened =
          mode === 'owned' ? take(plan.open('shop', 'gate', { seed: 71, onOutput })) : undefined
        const session =
          opened?.session ??
          runtime.run(runtime.from(project, world.instance('gate', 'Store', random.seed(71))), {
            onOutput,
          })
        const live = runtime.host(session),
          h = live.list()[0]
        const room = opened?.room ?? take(plan.attach('shop', 'gate', session, h))
        try {
          const viewers = ['Ada', 'Bo', 'Ada']
            .slice(0, n)
            .map((peer, i) => take(room.watch('seat' + i, peer)))
          assert.equal(room.count(), n)
          assert.equal(live.list().length, 1)
          assert.equal(live.read(h, starts), 1)
          const results: number[] = []
          for (let round = 0; round < 2; round++) {
            live.post(h, 'roll', 1, live.entity(h, 'Gate'))
            const before = live.snapshot(h)
            assert.equal(before.inbox.length, 1)
            for (let i = 0; i < 10; i++)
              for (const v of viewers) assert.equal(take(v.poll()).point.steps, round)
            assert.deepEqual(live.snapshot(h), before)
            live.step(h)
            assert.equal(live.inspect(h).pending, 0)
            results.push(live.read(h, draw))
          }
          draws.push(results)
          for (const v of viewers) {
            v.close()
            v.close()
            rejected(v.poll(), 'closed')
          }
          assert.equal(room.count(), 0)
          assert.deepEqual(outputs, ['ready'])
          take(room.close())
          take(room.close())
          if (opened) assert.throws(() => runtime.host(session), /runtime.closed/)
          else {
            live.post(h, 'roll', 1, live.entity(h, 'Gate'))
            live.step(h)
            assert.equal(live.inspect(h).steps, 3)
          }
        } finally {
          room.close()
          runtime.close(session)
        }
      }
      assert.deepEqual(draws, [draws[0], draws[0], draws[0]])
      assert.notEqual(draws[0][0], draws[0][1])
    },
  )

  test('H0-B: ' + mode + ' publishes only the visible shop fields with independent baselines', () => {
    const { plan, project } = shop()
    const opened = mode === 'owned' ? take(plan.open('shop', 'shop1', { seed: 71 })) : undefined
    const session =
      opened?.session ??
      runtime.run(runtime.from(project, world.instance('shop1', 'Store', random.seed(71))))
    const live = runtime.host(session),
      h = live.list()[0]
    const room = opened?.room ?? take(plan.attach('shop', 'shop1', session, h))
    try {
      const outputs: unknown[] = []
      live.subscribe(h, ({ output }) => outputs.push([output.name, output.value]))
      const a = take(room.watch('a', 'Ada')),
        b = take(room.watch('b', 'Bo'))
      const first = take(a.poll()),
        other = take(b.poll())
      expectFields(first, 'snapshot', 1, [8, 20, 0])
      expectFields(other, 'snapshot', 1, [8])
      assert.deepEqual(first.point, other.point)
      assert.notEqual(first.packet.session, other.packet.session)
      live.post(h, 'purchaseItem', 2, live.entity(h, 'Counter'))
      const pending = live.snapshot(h)
      const extra = take(room.watch('extra', 'Ada'))
      for (let i = 0; i < 10; i++) expectFields(take(extra.poll()), 'snapshot', i + 1, [8, 20, 0])
      extra.close()
      assert.deepEqual(live.snapshot(h), pending)
      live.step(h)
      const second = take(a.poll(cursor(first))),
        bo = take(b.poll(cursor(other)))
      expectFields(second, 'delta', 2, [6, 12, 2])
      expectFields(bo, 'delta', 2, [6])
      assert.deepEqual(second.point, bo.point)
      assert.equal(bo.point.positionUs, 8333)
      assert.equal(bo.point.steps, 1)
      assert.equal(live.inspect(h).pending, 0)
      assert.deepEqual(outputs, [['supplied', 2]])
      for (const [v, f, values] of [
        [a, second, [6, 12, 2]],
        [b, bo, [6]],
      ] as const) {
        const repeated = take(v.poll(cursor(f)))
        expectFields(repeated, 'delta', 3, [])
        assert.deepEqual(repeated.point, second.point)
        expectFields(take(v.poll({ ...cursor(f), cursor: 999 })), 'snapshot', 4, [...values])
      }
    } finally {
      take(room.close())
      runtime.close(session)
    }
  })
}

test('H0-B: dropping, reassigning and reconnecting a seat cannot replay old private data', () => {
  const { room, session } = take(shop().plan.open('shop', 'audience', { seed: 71 }))
  try {
    const a = take(room.watch('north', 'Ada')),
      b = take(room.watch('south', 'Bo'))
    const view = hosting.spectatorView(a)
    const first = take(a.poll())
    take(view.accept(first))
    assert.equal(view.read(cash), 20)
    const other = take(b.poll())
    const mismatched = take(a.poll(cursor(other)))
    expectFields(mismatched, 'snapshot', 2, [8, 20, 0])
    buy(session)
    const recovery = take(a.poll(view.after))
    expectFields(recovery, 'snapshot', 3, [6, 12, 2])
    assert.equal(take(view.accept(recovery)), true)
    assert.equal(take(view.accept(mismatched)), false)
    assert.equal(view.read(cash), 12)
    const delayed = take(a.poll())
    const replacement = take(room.watch('north', 'Bo')),
      restricted = hosting.spectatorView(replacement)
    assert.equal(view.read(cash), undefined)
    assert.equal(view.read(items), undefined)
    assert.equal(view.after, undefined)
    rejected(a.poll(), 'stale')
    rejected(view.accept(delayed), 'stale')
    rejected(restricted.accept(delayed), 'stale')
    const full = take(replacement.poll(cursor(delayed)))
    expectFields(full, 'snapshot', 1, [6])
    take(restricted.accept(full))
    assert.equal(restricted.read(stock), 6)
    assert.equal(restricted.read(cash), undefined)
    a.close()
    assert.equal(room.count(), 2)
    const renewed = take(room.watch('north', 'Ada'))
    expectFields(take(renewed.poll()), 'snapshot', 1, [6, 12, 2])
    const reconnect = take(room.watch('north', 'Ada'))
    rejected(renewed.poll(), 'stale')
    expectFields(take(reconnect.poll(cursor(first))), 'snapshot', 1, [6, 12, 2])
    room.revoke('north')
    rejected(reconnect.poll(), 'stale')
    assert.equal(room.count(), 1)
    expectFields(take(b.poll(cursor(other))), 'delta', 2, [6])
  } finally {
    take(room.close())
  }
})

test('H0-C: different plans cannot open a second writer or alias the same live instance', () => {
  const { plan } = shop()
  const other = shop(counter(), 'manual', 120, 'alternate').plan
  const { session, room } = take(plan.open('shop', 'owned', { seed: 71 }))
  const live = runtime.host(session),
    h = live.list()[0]
  try {
    const current = take(room.watch('one', 'Ada'))
    const before = live.snapshot(h)
    for (const result of [other.open('shop', 'owned'), other.attach('shop', 'alias', session, h)]) {
      const error = rejected(result, 'owner')
      assert.deepEqual(error.path, ['alternate', 'rooms', 0, 'owner'])
      assert.deepEqual(error.cause?.path, ['store', 'rooms', 0, 'owner'])
    }
    rejected(other.attach('shop', 'alias', session, { ...h }), 'stale')
    assert.deepEqual(live.snapshot(h), before)
    assert.equal(room.count(), 1)
    expectFields(take(current.poll()), 'snapshot', 1, [8, 20, 0])
    // A failed binding must free its reservation for an independent game.
    const independent = take(other.open('shop', 'alias'))
    take(independent.room.close())
    buy(session)
    expectFields(take(current.poll()), 'snapshot', 2, [6, 12, 2])
  } finally {
    take(room.close())
  }
})

test('H0-C: reject a different game or applied clock before subscribing, then allow a correct binding', () => {
  const { plan, project } = shop()
  const other = counter()
  const altered = other.game
  const price = altered.entities[0].components.find((c) => c.id === 'unitPrice')
  assert.ok(price?.kind === 'component')
  price.initial = 5
  const changed = runtime.run(
    runtime.from(
      { ...project, definitions: [{ ...project.definitions[0], game: altered }] },
      world.instance('other', 'Store'),
    ),
  )
  const slower = runtime.run(runtime.from(project, world.instance('slow', 'Store', clock.manual(10))))
  try {
    for (const [session, code] of [
      [changed, 'game'],
      [slower, 'driver'],
    ] as const) {
      const owner = runtime.host(session),
        h = owner.list()[0]
      const before = owner.snapshot(h)
      rejected(plan.attach('shop', 'retry', session, h), code)
      assert.deepEqual(owner.snapshot(h), before)
    }
    const actual = shop(counter(), 'manual', 10).plan
    const room = take(actual.attach('shop', 'retry', slower, runtime.host(slower).list()[0]))
    const a = take(room.watch('window', 'Ada'))
    runtime.apply(slower, world.configure(world.ref('slow'), clock.manual(15)))
    rejected(a.poll(), 'stale')
    assert.equal(room.count(), 0)
    take(room.close())
  } finally {
    runtime.close(changed)
    runtime.close(slower)
  }
})

test('H0-C: a shared automatic clock gets one time payment and cannot open a manual owner', () => {
  const { plan, project } = shop(counter(), 'realtime')
  rejected(plan.open('shop', 'east'), 'unsupported')
  const session = runtime.run(
    runtime.from(
      project,
      ...['east', 'west'].map((name) => world.instance(name, 'Store', random.seed(71))),
    ),
  )
  const owner = runtime.host(session)
  try {
    const rooms = owner.list().map((h) => take(plan.attach('shop', h.id, session, h)))
    const viewers = rooms.map((room) => take(room.watch('seat', 'Bo')))
    assert.deepEqual(owner.advance(0.1, 'realtime'), [])
    for (const v of viewers) {
      const { point } = take(v.poll())
      assert.equal(point.steps, 12)
      assert.equal(point.positionUs, 100000)
    }
    for (const room of rooms) take(room.close())
  } finally {
    runtime.close(session)
  }
})

test('H0-A: reset revokes old readers and late close cannot dispose a replacement generation', () => {
  const { plan } = shop()
  const { room, session } = take(plan.open('shop', 'reset'))
  const owner = runtime.host(session),
    old = owner.list()[0]
  try {
    const a = take(room.watch('seat', 'Ada')),
      view = hosting.spectatorView(a)
    const first = take(a.poll())
    take(view.accept(first))
    assert.throws(() => owner.restore({ ...owner.snapshot(old), version: 2 }, old.id, old))
    expectFields(take(a.poll(view.after)), 'delta', 2, [])
    const next = owner.reset(old)
    assert.equal(view.read(cash), undefined)
    rejected(a.poll(), 'stale')
    assert.equal(room.count(), 0)
    rejected(plan.attach('shop', 'reset', session, next), 'unavailable')
    owner.start(next)
    const replacement = take(plan.attach('shop', 'reset', session, next))
    take(room.close())
    const b = take(replacement.watch('seat', 'Bo'))
    const full = take(b.poll(cursor(first)))
    expectFields(full, 'snapshot', 1, [8])
    assert.notEqual(first.point.ownerTerm, full.point.ownerTerm)
    assert.notEqual(first.point.generation, full.point.generation)
    owner.step(next)
    assert.equal(take(b.poll()).point.steps, 1)
    runtime.close(session)
    rejected(b.poll(), 'stale')
    take(replacement.close())
  } finally {
    runtime.close(session)
  }
})

test('H0-D: a split read detects an impossible row, while the original frame stays pinned', () => {
  const { plan } = shop()
  const { room, session } = take(plan.open('shop', 'pinned', { seed: 71 }))
  const live = runtime.host(session),
    h = live.list()[0]
  try {
    const a = take(room.watch('seat', 'Ada')),
      b = take(room.watch('other', 'Bo'))
    const first = take(a.poll())
    const old = live.read(h, cash)
    let during: Result<unknown> | undefined, closeDuring: Result<unknown> | undefined
    live.subscribe(h, () => {
      during = a.poll()
      closeDuring = room.close()
    })
    buy(session)
    rejected(during!, 'busy')
    rejected(closeDuring!, 'busy')
    const valid = ([balance, count]: number[]) => balance === 20 - count * 4
    assert.equal(valid([old, live.read(h, items)]), false)
    const next = take(a.poll(cursor(first)))
    for (const frame of [first, next]) {
      assert.ok(valid(frame.packet.fields.slice(1).map((f) => f.value)))
      assert.equal(Reflect.set(frame.packet.fields[1], 'value', -1), false)
    }
    expectFields(first, 'snapshot', 1, [8, 20, 0])
    expectFields(next, 'delta', 2, [6, 12, 2])
    const before = live.snapshot(h)
    assert.deepEqual(Reflect.ownKeys(a).sort(), ['close', 'poll'])
    for (const kind of ['buy', 'act', 'command', 'confirm', 'post', 'step', 'manage', 'join']) {
      const attempt = a.poll({ ...cursor(next), kind, peer: 'Ada', value: 1 } as hosting.SpectatorCursor)
      const error = rejected(attempt, 'authority')
      assert.deepEqual(error.context, {})
      assert.equal(error.cause, undefined)
    }
    function detached(value: unknown) {
      if (!value || typeof value !== 'object') return
      assert.ok(![session, live, h, room].some((source) => source === value))
      assert.ok(Object.isFrozen(value))
      for (const item of Object.values(value)) {
        assert.notEqual(typeof item, 'function')
        detached(item)
      }
    }
    detached(first)
    detached(next)
    assert.deepEqual(live.snapshot(h), before)
    expectFields(take(a.poll(cursor(next))), 'delta', 3, [])
    expectFields(take(b.poll()), 'snapshot', 1, [6])
  } finally {
    take(room.close())
  }
})

for (const completed of [0, 1]) {
  test(
    'H0-D: a failed step exposes only the last success after ' + completed + ' complete steps',
    () => {
      const score = ref('Gate', 'score')
      const scoreAndNotify = () => sequence(increment('score', 1), emit('private', 1))
      const policy = network(
        entity(
          'Gate',
          component('score', 0),
          when(at(seconds(0.01)), scoreAndNotify()),
          when(at(seconds(0.11)), scoreAndNotify()),
          when(at(seconds(completed ? 0.12 : 0.02)), fail('gate.jam')),
        ),
        replicate(score, serverOnly()),
      )
      const { plan } = shop(policy, 'manual', 10)
      const { room, session } = take(plan.open('shop', 'failure', { seed: 71 }))
      try {
        const live = runtime.host(session),
          h = live.list()[0]
        const a = take(room.watch('a', 'Ada'))
        let busy = 0
        live.subscribe(h, () => {
          rejected(a.poll(), 'busy')
          busy++
        })
        const good = take(a.poll())
        assert.equal(good.state, 'live')
        assert.throws(() => live.step(h, completed + 1), /gate.jam/)
        assert.equal(busy, completed + 1)
        const repeat = take(a.poll(cursor(good)))
        assert.equal(repeat.state, 'halted')
        assert.deepEqual(repeat.point, {
          ...good.point,
          steps: completed,
          positionUs: completed * 100000,
        })
        assert.equal(repeat.packet.kind, 'delta')
        assert.equal(repeat.packet.base, 1)
        assert.equal(repeat.packet.cursor, 2)
        assert.deepEqual(
          repeat.packet.fields,
          completed ? [{ field: 'Gate.score', value: 1, tick: 100000 }] : [],
        )
        assert.doesNotMatch(JSON.stringify(repeat), /private|gate.jam/)
        assert.equal(live.read(h, score), completed + 1)
        const frame = take(a.poll())
        assert.equal(frame.state, 'halted')
        assert.equal(frame.packet.cursor, 3)
        assert.equal(frame.point.steps, completed)
        assert.equal(frame.point.positionUs, completed * 100000)
        assert.equal(frame.packet.fields[0].value, completed)
        assert.doesNotMatch(JSON.stringify(frame), /private|gate.jam/)
        rejected(room.watch('b', 'Bo'), 'unavailable')
      } finally {
        take(room.close())
      }
    },
  )
}

test('H0-A: startup reserves the room before time zero and a failed start releases it', () => {
  const starts = ref('Gate', 'starts')
  const gate = (stop: boolean) =>
    network(
      entity(
        'Gate',
        component('starts', 0),
        when(
          at(seconds(0)),
          stop ? fail('gate.jam') : sequence(increment('starts', 1), emit('ready', 1)),
        ),
      ),
      replicate(starts, serverOnly()),
    )
  rejected(shop(gate(true)).plan.open('shop', 'start'), 'unavailable')
  const { plan } = shop(gate(false))
  const attempts: Result<unknown>[] = []
  const { room, session } = take(
    plan.open('shop', 'start', { seed: 71, onOutput: () => attempts.push(plan.open('shop', 'start')) }),
  )
  assert.equal(attempts.length, 1)
  rejected(attempts[0], 'owner')
  const owner = runtime.host(session)
  owner.stop(owner.list()[0])
  take(room.close())
  assert.throws(() => runtime.host(session), /runtime.closed/)
})

test('H0-B: changing the publication policy clears the old seat even for the same peer', () => {
  const { plan, project } = shop()
  const session = runtime.run(runtime.from(project, world.instance('same', 'Store', random.seed(71))))
  const owner = runtime.host(session),
    h = owner.list()[0]
  try {
    owner.step(h, 7)
    owner.pause(h)
    const room = take(plan.attach('shop', 'policy', session, h))
    const a = take(room.watch('north', 'Ada')),
      prev = hosting.spectatorView(a)
    const original = take(a.poll())
    assert.equal(original.point.steps, 7)
    take(prev.accept(original))
    assert.equal(prev.read(cash), 20)
    take(room.close())
    const narrow = counter()
    narrow.fields.splice(1)
    narrow.contracts![0].version++
    const next = take(shop(narrow).plan.attach('shop', 'policy', session, h))
    const b = take(next.watch('north', 'Ada')),
      view = hosting.spectatorView(b)
    const current = take(b.poll(cursor(original)))
    assert.equal(owner.inspect(h).status, 'paused')
    assert.equal(current.point.steps, 7)
    expectFields(current, 'snapshot', 1, [8])
    assert.equal(prev.read(cash), undefined)
    rejected(view.accept(original), 'stale')
    take(view.accept(current))
    assert.equal(view.read(cash), undefined)
    take(next.close())
  } finally {
    runtime.close(session)
  }
})

test('H0-D: the owner can finish the next point between two field encodes without mixing frames', () => {
  const columns = [...linkNetwork(counter()).fields.values()]
  const later = { steps: 1, positionUs: 8333, halted: false, values: [6, 12, 2] }
  let point = { steps: 0, positionUs: 0, halted: false, values: [8, 20, 0] }
  // A test-only getter publishes the next immutable group just as cash is encoded.
  Object.defineProperty(point.values, 1, {
    get() {
      point = later
      return 20
    },
  })
  const seats = audience({ roomId: 'counter', ownerTerm: 1, generation: 1 }, columns, () => point)
  const a = take(seats.watch('window', 'Ada'))
  const first = take(a.poll())
  assert.equal(point, later)
  expectFields(first, 'snapshot', 1, [8, 20, 0])
  expectFields(take(a.poll(cursor(first))), 'delta', 2, [6, 12, 2])
  seats.end('closed')
})

test('H0-B: only a current acknowledgement can reuse the same committed samples', () => {
  const columns = [...linkNetwork(counter()).fields.values()]
  let reads = 0,
    gates = 0
  let point = { steps: 0, positionUs: 0, halted: false, values: [8, 20, 0] }
  Object.defineProperty(point.values, 1, {
    get() {
      reads++
      return 20
    },
  })
  const seats = audience({ roomId: 'counter', ownerTerm: 1, generation: 1 }, columns, () => {
    gates++
    return point
  })
  try {
    const a = take(seats.watch('north', 'Ada'))
    const first = take(a.poll())
    const repeated = take(a.poll(cursor(first)))
    expectFields(repeated, 'delta', 2, [])
    assert.equal(reads, 1)
    assert.equal(gates, 3)
    assert.equal(Reflect.set(repeated.packet.fields, '0', first.packet.fields[1]), false)
    assert.equal(Reflect.set(repeated.packet, 'cursor', 99), false)
    assert.equal(Reflect.set(repeated.point, 'steps', 17), false)
    const replacement = take(a.poll(cursor(first)))
    expectFields(replacement, 'snapshot', 3, [8, 20, 0])
    assert.equal(reads, 2)
    const b = take(seats.watch('south', 'Ada'))
    const second = take(b.poll())
    expectFields(second, 'snapshot', 1, [8, 20, 0])
    assert.equal(reads, 3)
    // A precise tick alone is not sufficient to identify a committed step.
    point = { ...point, steps: 1, values: [6, 12, 2] }
    const changed = take(a.poll(cursor(replacement)))
    expectFields(changed, 'delta', 4, [6, 12, 2])
    point = { ...point, halted: true }
    const halted = take(a.poll(cursor(changed)))
    expectFields(halted, 'delta', 5, [])
    assert.equal(halted.state, 'halted')
    assert.equal(changed.state, 'live')
    seats.revoke('north')
    rejected(a.poll(cursor(halted)), 'stale')
    expectFields(take(b.poll(cursor(second))), 'delta', 2, [6, 12, 2])
  } finally {
    seats.end('closed')
  }
})

test('H0-D: cursor validation uses only the three own data fields without running accessors', () => {
  const { room } = take(shop().plan.open('shop', 'cursor', { seed: 71 }))
  try {
    const a = take(room.watch('north', 'Ada'))
    const first = take(a.poll())
    const ack = cursor(first)
    let reads = 0
    const getter = Object.defineProperty({ ...ack }, 'cursor', {
      enumerable: true,
      get() {
        reads++
        return ack.cursor
      },
    })
    const cyclic = { ...ack, cursor: {} }
    cyclic.cursor = cyclic
    for (const invalid of [
      getter,
      { ...ack, [Symbol('extra')]: true },
      Object.defineProperty({ ...ack }, 'extra', { value: true }),
      Object.defineProperty({ ...ack }, 'epoch', { enumerable: false }),
      Object.assign(Object.create({ peer: 'Ada' }), ack),
      { ...ack, cursor: Infinity },
      { ...ack, epoch: 1n },
      cyclic,
    ])
      rejected(a.poll(invalid), 'authority')
    assert.equal(reads, 0)
    const exact = Object.assign(Object.create(null), {
      cursor: ack.cursor,
      epoch: ack.epoch,
      session: ack.session,
    })
    const second = take(a.poll(exact))
    expectFields(second, 'delta', 2, [])
    // The stored cursor is stale. Reading again through a proxy would let it
    // present a different cursor after the own-data check.
    const stale = new Proxy(ack, {
      get(target, name, receiver) {
        reads++
        return name === 'cursor' ? second.packet.cursor : Reflect.get(target, name, receiver)
      },
    })
    const reset = take(a.poll(stale))
    expectFields(reset, 'snapshot', 3, [8, 20, 0])
    assert.equal(reads, 0)
    const revoked = new Proxy(cursor(reset), {
      ownKeys(target) {
        room.revoke('north')
        return Reflect.ownKeys(target)
      },
    })
    rejected(a.poll(revoked), 'stale')
    assert.equal(room.count(), 0)
  } finally {
    take(room.close())
  }
})

for (const change of ['reset', 'restore', 'stop then reset'] as const) {
  test('H0-A: an expired room cannot reclaim an empty session after ' + change, () => {
    const { plan } = shop()
    const { room, session } = take(plan.open('shop', 'store', { seed: 71 }))
    const live = runtime.host(session)
    const [h] = live.list()
    try {
      const spectator = take(room.watch('seat', 'Ada'))
      if (change === 'stop then reset') live.stop(h)
      const next = change === 'restore' ? live.restore(live.snapshot(h), h.id, h) : live.reset(h)
      rejected(spectator.poll(), 'stale')
      live.dispose(next)
      take(room.close())
      assert.equal(runtime.host(session), live)
      const fresh = live.instantiate('Store', 'store', 71)
      live.start(fresh)
      take(room.close())
      live.step(fresh)
      assert.equal(live.inspect(fresh).steps, 1)
    } finally {
      runtime.close(session)
    }
  })
}

for (const latestFirst of [true, false]) {
  test(
    'H0-A: clock replacement hands the session back permanently, latest closes first ' + latestFirst,
    () => {
      const { plan } = shop()
      const { room, session } = take(plan.open('shop', 'store', { seed: 71 }))
      const live = runtime.host(session)
      const [h] = live.list()
      try {
        const old = take(room.watch('window', 'Ada'))
        const target = world.ref('store')
        runtime.apply(session, world.configure(target, clock.fixed(90, 'manual')))
        rejected(old.poll(), 'stale')
        runtime.apply(session, world.configure(target, clock.fixed(120, 'manual')))
        const next = take(plan.attach('shop', 'store', session, h))
        live.post(h, 'purchaseItem', 2, live.entity(h, 'Counter'))
        for (const r of latestFirst ? [next, room] : [room, next]) take(r.close())
        assert.equal(runtime.host(session), live)
        assert.equal(live.inspect(h).pending, 1)
        live.step(h)
        assert.equal(live.read(h, cash), 12)
      } finally {
        runtime.close(session)
      }
    },
  )
}

test('H0-A: closing the original room releases only its world after the session grows', () => {
  const { plan } = shop()
  const { room, session } = take(plan.open('shop', 'east', { seed: 71 }))
  const live = runtime.host(session)
  const [east] = live.list()
  try {
    const a = take(room.watch('a', 'Ada'))
    const west = live.instantiate('Store', 'west', 71)
    live.start(west)
    const other = take(plan.attach('shop', 'west', session, west))
    const b = take(other.watch('b', 'Bo'))
    live.post(west, 'purchaseItem', 2, live.entity(west, 'Counter'))
    take(room.close())
    rejected(a.poll(), 'closed')
    assert.equal(runtime.host(session), live)
    assert.deepEqual(live.list(), [west])
    assert.throws(() => live.inspect(east), /world.stale/)
    live.step(west)
    expectFields(take(b.poll()), 'snapshot', 1, [6])
    take(other.close())
    live.step(west)
    assert.equal(live.inspect(west).steps, 2)
  } finally {
    runtime.close(session)
  }
})

test('H0-A: a failed replacement or direct disposal of the sole world keeps the close obligation', () => {
  const { plan } = shop()
  for (const end of ['failure', 'dispose', 'stop-dispose']) {
    const { room, session } = take(plan.open('shop', 'single', { seed: 71 }))
    const live = runtime.host(session)
    const [h] = live.list()
    try {
      if (end === 'failure')
        assert.throws(() => live.restore({ ...live.snapshot(h), version: 2 }, h.id, h))
      else {
        if (end === 'stop-dispose') live.stop(h)
        live.dispose(h)
      }
      take(room.close())
      assert.throws(() => runtime.host(session), /runtime.closed/)
    } finally {
      runtime.close(session)
    }
  }
})
