import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { at, emit, entity, fail, seconds, when } from '../packages/engine/src/composition'
import { hosting, runtime } from '../packages/engine/src/public'
import { compileNetwork, network, replica } from '../packages/engine/src/network'
import type { Result } from '../packages/engine/src/result'
import { cash, counter, items, stock } from './network-counter'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function denied(result: Result<unknown>, code: string) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, code)
  assert.deepEqual(result.error.context, {})
  assert.deepEqual(result.error.path, [])
  assert.equal(result.error.cause, undefined)
}

function shop(t: TestContext, { history = 64, capacity = 256, hz = 120, sale = counter() } = {}) {
  const policy = hosting.roomFragment('store', {
    version: 1,
    rooms: [
      {
        id: 'shop',
        world: 'Store',
        owner: 'worldRuntime',
        driver: { kind: 'manual', source: 'manual' },
        publish: { replication: 'sale', after: 'step' },
        recovery: 'volatile',
      },
    ],
  })
  const commands = hosting.roomFragment('timing', {
    version: 1,
    rooms: [
      {
        id: 'shop',
        commands: { version: 2, boundary: 'beforeStep', history },
      },
    ],
  })
  const project = {
    version: 1,
    definitions: [{ id: 'Store', game: sale.game, clock: { source: 'manual', hz }, capacity }],
  }
  const plan = take(hosting.compileHosting(hosting.composeRooms(policy, commands), project, { sale }))
  const outputs: [number, string, number][] = []
  const opened = take(
    plan.open('shop', 'morning', {
      seed: 71,
      onOutput: ({ output }) => {
        outputs.push([output.time, output.name, output.value])
      },
    }),
  )
  const { session, room } = opened
  t.after(() => take(room.close()))
  const live = runtime.host(session)
  const [world] = live.list()
  const host = room.commands!
  const ada = take(host.join('left', 'Ada'))
  const state = () => [stock, cash, items].map((field) => live.read(world, field))
  const pending = () => live.inspect(world).pending
  const step = (count = 1) => live.step(world, count)
  return { ada, room, host, state, outputs, pending, step, live, world, plan, session }
}

function buy(
  { scope, epoch }: hosting.CommandConnection,
  sequence = 1,
  value = 2,
): hosting.CommandRequest {
  return { kind: 'submit', version: 2, scope, epoch, sequence, id: 'buy', value }
}

function lookup(
  { scope, epoch }: hosting.CommandConnection,
  request: hosting.CommandRequest,
): hosting.CommandLookup {
  return { kind: 'lookup', version: 2, scope, epoch, request }
}

test('H1-A: a lost v1 reply still confirms the immediate purchase at tick zero', () => {
  const server = compileNetwork(counter()).server('morning', { seed: 71 })
  try {
    const player = replica('Ada')
    take(player.accept(take(server.join('Ada'))))
    const q = take(player.act('buy', 2))
    take(server.exchange('Ada', q))
    take(player.accept(take(server.join('Ada'))))
    const reply = take(server.exchange('Ada', player.confirm(q)))
    assert.ok(reply.kind === 'confirmation')
    assert.equal(reply.receipt.tick, 0)
    assert.equal(reply.receipt.result.ok, true)
    assert.equal(server.read(cash), 12)
    assert.equal(player.processed, 1)
    denied(server.exchange('Ada', q), 'network.epoch')
  } finally {
    server.dispose()
  }
})

test('H1-A: one receipt per closed input, one delivery despite lost admission and final replies', (t) => {
  const { room, host, ada, outputs, state, step, pending, plan, session, world } = shop(t)
  assert.deepEqual(Object.keys(ada).sort(), ['close', 'epoch', 'exchange', 'scope'])
  assert.ok(Object.isFrozen(ada.scope))
  const a = take(room.watch('left', 'Ada')),
    b = take(room.watch('right', 'Bo'))
  const view = hosting.spectatorView(a)
  take(view.accept(take(a.poll())))
  const q = buy(ada)
  assert.equal(take(ada.exchange(lookup(ada, q))).kind, 'notAccepted')
  const response = take(ada.exchange(q))
  assert.deepEqual(response, {
    version: 2,
    scope: q.scope,
    epoch: 1,
    requestEpoch: 1,
    sequence: 1,
    kind: 'accepted',
    step: 1,
  })
  assert.deepEqual(take(ada.exchange({ ...q })), response)
  assert.deepEqual(take(ada.exchange(lookup(ada, q))), response)
  assert.deepEqual(state(), [8, 20, 0])
  assert.equal(pending(), 1)
  assert.deepEqual(outputs, [])
  step()
  const point = { steps: 1, positionUs: 8333 }
  const final = { ...response, kind: 'final', point, inputUs: 0, status: 'applied' }
  assert.deepEqual(take(ada.exchange(q)), final)
  assert.deepEqual(take(ada.exchange(lookup(ada, q))), final)
  const frame = take(a.poll(view.after))
  assert.deepEqual([frame.packet.cursor, frame.packet.processed], [2, 0])
  assert.equal(frame.point.positionUs, 8333)
  take(view.accept(frame))
  assert.deepEqual(
    [stock, cash, items].map((f) => view.read(f)),
    [6, 12, 2],
  )
  assert.deepEqual(
    take(b.poll()).packet.fields.map((f) => [f.field, f.value]),
    [['Counter.stock', 6]],
  )
  const next = take(host.reconnect(q.scope.participantId))
  assert.deepEqual(take(next.exchange(lookup(next, q))), { ...final, epoch: 2 })
  assert.deepEqual(outputs, [[0, 'supplied', 2]])
  assert.deepEqual(state(), [6, 12, 2])
  assert.equal(pending(), 0)
  const attachment = plan.attach('shop', 'alias', session, world)
  assert.ok(!attachment.ok && attachment.error.code === 'hosting.unsupported')
})

test('H1-B: reject before allocating, compare immutable originals before new argument checks', (t) => {
  const { ada, host, state, pending, step } = shop(t)
  const bo = take(host.join('right', 'Bo'))
  const q = buy(ada)
  denied(bo.exchange(buy(bo)), 'network.authority')
  denied(ada.exchange({ ...q, id: 'remove' }), 'network.authority')
  denied(ada.exchange({ ...q, value: 4 }), 'network.argument')
  denied(ada.exchange({ ...q, sequence: 2 }), 'network.order')
  denied(ada.exchange({ ...q, version: 1 }), 'hosting.unsupported')
  for (const extra of [
    { target: 'Counter' },
    { event: 'purchaseItem' },
    { step: 1 },
    { peer: 'Ada' },
    { value: Infinity },
    { sequence: 0 },
    { sequence: 2 ** 53 },
    { value: undefined },
  ])
    denied(ada.exchange({ ...q, ...extra }), 'schema.invalid')
  let invoked = false
  denied(
    ada.exchange({
      ...q,
      get value() {
        invoked = true
        return 2
      },
    }),
    'schema.invalid',
  )
  assert.equal(invoked, false)
  assert.equal(pending(), 0)
  const sent = { ...q }
  take(ada.exchange(sent))
  sent.value = 3
  for (const after of [false, true]) {
    if (after) step()
    denied(ada.exchange(sent), 'network.conflict')
    denied(ada.exchange({ ...q, value: 4 }), 'network.conflict')
    denied(ada.exchange(lookup(ada, sent)), 'network.conflict')
    assert.equal(take(ada.exchange(q)).kind, after ? 'final' : 'accepted')
  }
  const { value: _, ...omitted } = buy(ada, 2)
  take(ada.exchange(omitted))
  denied(ada.exchange(buy(ada, 2, 1)), 'network.conflict')
  step()
  assert.deepEqual(state(), [5, 8, 3])
})

test('H1-B: host diagnostics retain the mixed FIFO slots without exposing purchase data', (t) => {
  const { host, ada, live, world, step, outputs, state } = shop(t, { history: 2 })
  const inspect = () => take(host.inspect(ada.scope.participantId))
  live.post(world, 'purchaseItem', 1, live.entity(world, 'Counter'))
  take(ada.exchange(buy(ada)))
  take(ada.exchange(buy(ada)))
  take(ada.exchange(buy(ada, 2)))
  const pending = inspect()
  assert.deepEqual(pending, {
    acceptedThrough: 2,
    finalizedThrough: 0,
    halted: false,
    retained: [
      { sequence: 1, step: 1, order: 2 },
      { sequence: 2, step: 1, order: 3 },
    ],
  })
  step()
  assert.deepEqual(inspect(), { ...pending, finalizedThrough: 2 })
  assert.deepEqual(
    outputs.map((o) => o[2]),
    [1, 2, 2],
  )
  assert.deepEqual(state(), [3, 0, 5])
  take(ada.exchange(buy(ada, 3)))
  assert.equal(inspect().retained.length, 3)
  step()
  assert.deepEqual(inspect().retained, [
    { sequence: 2, step: 1, order: 3 },
    { sequence: 3, step: 2, order: 1 },
  ])
  assert.equal(pending.finalizedThrough, 0)
  assert.ok(Object.isFrozen(pending.retained[0]))
})

test('H1-B: rule rejections consume a number and do not block later orders', (t) => {
  const { ada, state, outputs, step, host } = shop(t)
  const qs = [3, 3, 1].map((n, i) => buy(ada, i + 1, n))
  for (const q of qs) take(ada.exchange(q))
  step()
  assert.deepEqual(state(), [4, 4, 4])
  const replies = qs.map((q) => take(ada.exchange(q)))
  assert.deepEqual(
    replies.map((r) => r.kind === 'final' && r.status),
    ['applied', 'rejected', 'applied'],
  )
  assert.ok(replies[1].kind === 'final' && replies[1].status === 'rejected')
  assert.equal(replies[1].code, 'supply.insufficient')
  const renewed = take(host.reconnect(ada.scope.participantId))
  assert.deepEqual(take(renewed.exchange(lookup(renewed, qs[1]))), { ...replies[1], epoch: 2 })
  assert.deepEqual(outputs, [
    [0, 'supplied', 3],
    [0, 'supplied', 1],
  ])
})

for (const first of ['post', 'buy']) {
  test('H1-B: mixed inbox respects ' + first + ' first and redacts private rule failures', (t) => {
    const { ada, state, outputs, step, live, world } = shop(t)
    const empty = () => live.post(world, 'emptyStock', 1, live.entity(world, 'Counter'))
    const q = buy(ada)
    if (first === 'post') empty()
    const accepted = take(ada.exchange(q))
    if (first === 'buy') empty()
    step()
    assert.deepEqual(state(), first === 'post' ? [0, 20, 0] : [-2, 12, 2])
    const result = take(ada.exchange(q))
    assert.deepEqual(result, {
      ...accepted,
      kind: 'final',
      inputUs: 0,
      point: { steps: 1, positionUs: 8333 },
      ...(first === 'post'
        ? { status: 'rejected', code: 'network.actionRejected' }
        : { status: 'applied' }),
    })
    assert.deepEqual(outputs, first === 'post' ? [] : [[0, 'supplied', 2]])
  })
}

test('H1-C: after a lost request, fence the old writer before resubmitting an unused number', (t) => {
  const { ada, host, step, outputs } = shop(t)
  const old = buy(ada)
  const next = take(host.reconnect(ada.scope.participantId))
  assert.equal(take(next.exchange(lookup(next, old))).kind, 'notAccepted')
  denied(ada.exchange(old), 'hosting.stale')
  denied(next.exchange(old), 'hosting.stale')
  const q = buy(next)
  for (const field of ['ownerTerm', 'generation'] as const)
    denied(next.exchange({ ...q, scope: { ...q.scope, [field]: q.scope[field] + 1 } }), 'hosting.stale')
  take(next.exchange(q))
  next.close()
  const resumed = take(host.reconnect(q.scope.participantId))
  assert.equal(take(resumed.exchange(lookup(resumed, q))).kind, 'accepted')
  denied(resumed.exchange(buy(resumed)), 'network.conflict')
  resumed.close()
  step()
  const current = take(host.reconnect(q.scope.participantId))
  const final = take(current.exchange(lookup(current, q)))
  assert.deepEqual(final, {
    kind: 'final',
    status: 'applied',
    scope: q.scope,
    version: 2,
    epoch: 4,
    sequence: 1,
    requestEpoch: 2,
    step: 1,
    inputUs: 0,
    point: { steps: 1, positionUs: 8333 },
  })
  const second = buy(current, 2)
  take(current.exchange(second))
  step()
  const later = take(current.exchange(second))
  assert.ok(later.kind === 'final' && later.status === 'applied')
  assert.equal(later.inputUs, 8333)
  assert.deepEqual(
    outputs.map((o) => o[2]),
    [2, 2],
  )
})

test('H1-C: a replacement on the same seat and peer has no access to the former history', (t) => {
  const { room, host, ada, step, outputs, pending, state } = shop(t)
  const viewer = take(room.watch('left', 'Ada'))
  const view = hosting.spectatorView(viewer)
  take(view.accept(take(viewer.poll())))
  assert.equal(view.read(cash), 20)
  const id = ada.scope.participantId
  const q = buy(ada)
  take(ada.exchange(q))
  denied(host.history(id), 'hosting.authority')
  const replacement = take(host.join('left', 'Ada'))
  assert.notEqual(replacement.scope.participantId, id)
  assert.equal(view.read(cash), undefined)
  denied(ada.exchange(q), 'hosting.stale')
  denied(host.reconnect(id), 'hosting.authority')
  denied(replacement.exchange(lookup(replacement, q)), 'hosting.authority')
  const reader = take(host.history(id))
  denied(reader.exchange(buy(reader, 2)), 'hosting.authority')
  assert.equal(take(reader.exchange(lookup(reader, q))).kind, 'accepted')
  assert.equal(pending(), 1)
  step()
  assert.deepEqual(state(), [8, 20, 0])
  assert.deepEqual(outputs, [])
  assert.deepEqual(take(reader.exchange(lookup(reader, q))), {
    version: 2,
    kind: 'final',
    status: 'cancelled',
    code: 'hosting.cancelled',
    scope: q.scope,
    sequence: 1,
    epoch: 2,
    requestEpoch: 1,
    step: 1,
    point: { steps: 1, positionUs: 8333 },
  })
  denied(replacement.exchange(lookup(replacement, q)), 'hosting.authority')
  const purchase = buy(replacement)
  take(replacement.exchange(purchase))
  step()
  room.revoke('left')
  const late = take(host.history(replacement.scope.participantId))
  const final = take(late.exchange(lookup(late, purchase)))
  assert.ok(final.kind === 'final' && final.status === 'applied')
  assert.deepEqual(state(), [6, 12, 2])
  take(host.forget(id))
  denied(reader.exchange(lookup(reader, q)), 'hosting.stale')
  denied(host.history(id), 'hosting.authority')
})

test('H1-C: rejecting a malformed replacement preserves the queued order and its seat', (t) => {
  const { room, ada, host, step, state } = shop(t)
  const viewer = take(room.watch('left', 'Ada'))
  const q = buy(ada)
  take(ada.exchange(q))
  denied(host.join('left', ''), 'hosting.authority')
  assert.equal(take(ada.exchange(q)).kind, 'accepted')
  step()
  assert.deepEqual(state(), [6, 12, 2])
  assert.equal(take(viewer.poll()).point.steps, 1)
})

test('H1-C: reentrant seat changes cannot disconnect viewers during output delivery', (t) => {
  const { room, ada, step, live, world } = shop(t)
  const viewer = take(room.watch('left', 'Ada'))
  const other = take(room.watch('right', 'Bo'))
  const changes: Result<unknown>[] = []
  live.subscribe(world, () => {
    changes.push(room.watch('left', 'Ada'))
    room.revoke('right')
  })
  take(ada.exchange(buy(ada)))
  step()
  denied(changes[0], 'hosting.busy')
  assert.equal(room.count(), 2)
  assert.equal(take(viewer.poll()).point.steps, 1)
  assert.equal(take(other.poll()).point.steps, 1)
  assert.ok(live.diagnostics().some((problem) => problem.cause?.code === 'hosting.busy'))
})

test('H1-C: graceful drain only marks cancellations until the owner steps', (t) => {
  const { host, ada, pending, step, outputs } = shop(t)
  const q = buy(ada)
  take(ada.exchange(q))
  take(host.drain())
  denied(host.join('new', 'Ada'), 'hosting.closed')
  denied(ada.exchange(q), 'hosting.stale')
  const receipt = take(host.history(q.scope.participantId))
  assert.equal(take(receipt.exchange(lookup(receipt, q))).kind, 'accepted')
  assert.equal(pending(), 1)
  step()
  const final = take(receipt.exchange(lookup(receipt, q)))
  assert.ok(final.kind === 'final' && final.status === 'cancelled')
  assert.deepEqual(outputs, [])
})

for (const history of [2, 64]) {
  test('H1-C: pending orders never displace the last ' + history + ' decisions', (t) => {
    const { ada, step, state, outputs } = shop(t, { history })
    for (let i = 1; i <= history; i++) {
      take(ada.exchange(buy(ada, i)))
      step()
    }
    const last = buy(ada, history + 1)
    take(ada.exchange(last))
    const find = (n: number) => take(ada.exchange(lookup(ada, buy(ada, n))))
    assert.equal(find(1).kind, 'final')
    assert.equal(find(history + 1).kind, 'accepted')
    step()
    assert.equal(find(1).kind, 'expired')
    denied(ada.exchange(buy(ada)), 'network.expired')
    assert.equal(find(2).kind, 'final')
    const final = find(history + 1)
    assert.ok(
      final.kind === 'final' && final.status === 'rejected' && final.code === 'supply.insufficient',
    )
    assert.equal(find(history + 2).kind, 'notAccepted')
    assert.deepEqual(state(), [4, 4, 4])
    assert.equal(outputs.length, 2)
  })
}

for (const capacity of [2, 3]) {
  test('H1-C: duplicate checks precede capacity checks at inbox size ' + capacity, (t) => {
    const { ada, step, live, world, pending } = shop(t, { history: 2, capacity })
    const q = buy(ada)
    const accepted = take(ada.exchange(q))
    if (capacity === 2) live.post(world, 'emptyStock', 1, live.entity(world, 'Counter'))
    else take(ada.exchange(buy(ada, 2)))
    const blocked = buy(ada, capacity)
    denied(ada.exchange(blocked), 'hosting.capacity')
    assert.equal(take(ada.exchange(lookup(ada, blocked))).kind, 'notAccepted')
    assert.deepEqual(take(ada.exchange(q)), accepted)
    assert.equal(pending(), 2)
    step()
    assert.equal(take(ada.exchange(blocked)).kind, 'accepted')
  })
}

test('H1-C: lost volatile history cannot be resolved against a fresh room with the same name', (t) => {
  const { ada, room, host } = shop(t)
  const q = buy(ada)
  take(ada.exchange(q))
  take(room.close())
  denied(ada.exchange(lookup(ada, q)), 'hosting.stale')
  denied(host.reconnect(q.scope.participantId), 'hosting.stale')
  const reopened = shop(t)
  assert.notEqual(reopened.ada.scope.session, ada.scope.session)
  denied(reopened.ada.exchange(lookup(reopened.ada, q)), 'hosting.authority')
  assert.deepEqual(reopened.state(), [8, 20, 0])
  assert.equal(reopened.pending(), 0)
})

for (const failAt of [0.02, 0.12, 0]) {
  test(
    'H1-D: suppress outputs of a failed step and keep each closed result, fault time ' + failAt,
    (t) => {
      const sale = network(
        counter(),
        entity(
          'Gate',
          when(at(seconds(0.01)), emit('paid', 1)),
          ...(failAt ? [when(at(seconds(failAt)), fail('gate.jam'))] : []),
        ),
      )
      const { ada, room, host, live, world, outputs, step } = shop(t, { sale, hz: 10 })
      const view = take(room.watch('counter', 'Ada'))
      const q = buy(ada)
      const seen: string[] = []
      let paid = 0
      const reentry: Result<unknown>[] = []
      live.subscribe(world, () => {
        throw Error('observer fault')
      })
      live.subscribe(world, ({ output }) => {
        if (output.name === 'paid') paid++
        seen.push(output.name)
        reentry.push(ada.exchange(q), ada.exchange(lookup(ada, q)), host.join('left', 'Bo'), view.poll())
      })
      take(ada.exchange(q))
      if (failAt) assert.throws(() => step(failAt === 0.02 ? 1 : 2), /gate.jam/)
      else step()
      const failedFirst = failAt === 0.02
      assert.equal(paid, failedFirst ? 0 : 1)
      assert.deepEqual(seen, failedFirst ? [] : ['supplied', 'paid'])
      assert.deepEqual(
        outputs,
        failedFirst
          ? []
          : [
              [0, 'supplied', 2],
              [0.01, 'paid', 1],
            ],
      )
      assert.equal(reentry.length, failedFirst ? 0 : 8)
      for (const result of reentry) denied(result, 'hosting.busy')
      const frame = take(view.poll())
      assert.equal(frame.state, failAt ? 'halted' : 'live')
      assert.equal(frame.point.positionUs, failedFirst ? 0 : 100000)
      assert.deepEqual(
        frame.packet.fields.map((f) => f.value),
        failedFirst ? [8, 20, 0] : [6, 12, 2],
      )
      const final = take(ada.exchange(lookup(ada, q)))
      if (failedFirst) assert.equal(final.kind, 'unknown')
      else {
        assert.ok(final.kind === 'final' && final.status === 'applied')
        assert.deepEqual(final.point, { steps: 1, positionUs: 100000 })
        assert.ok(live.diagnostics().some((problem) => problem.code === 'world.observer'))
      }
      if (failAt) {
        denied(ada.exchange(q), 'hosting.halted')
        denied(host.join('other', 'Ada'), 'hosting.halted')
        assert.throws(() => step(), /world.transition/)
      } else assert.deepEqual(take(ada.exchange(q)), final)
      const reader = take(host.reconnect(ada.scope.participantId))
      assert.deepEqual(take(reader.exchange(lookup(reader, q))), { ...final, epoch: 2 })
      assert.equal(paid, failedFirst ? 0 : 1)
    },
  )
}

test('H1-C: forgetting a queued occupant frees history without reusing the slot or the identity', (t) => {
  const { host, ada, step, state, outputs, pending } = shop(t, { history: 2, capacity: 2 })
  const id = ada.scope.participantId
  const old = buy(ada)
  take(ada.exchange(old))
  denied(host.forget(id), 'hosting.authority')
  const next = take(host.join('left', 'Ada'))
  const former = take(host.history(id))
  take(host.forget(id))
  denied(host.inspect(id), 'hosting.authority')
  denied(former.exchange(lookup(former, old)), 'hosting.stale')
  denied(next.exchange(lookup(next, old)), 'hosting.authority')
  assert.equal(pending(), 1)

  const q = buy(next, 1, 1)
  take(next.exchange(q))
  denied(next.exchange(buy(next, 2)), 'hosting.capacity')
  assert.deepEqual(take(host.inspect(next.scope.participantId)).retained, [
    { sequence: 1, order: 2, step: 1 },
  ])
  step()
  assert.equal(pending(), 0)
  assert.deepEqual(outputs, [[0, 'supplied', 1]])
  assert.deepEqual(state(), [7, 16, 1])
  const result = take(next.exchange(q))
  assert.ok(result.kind === 'final' && result.status === 'applied')
  const accepted = take(next.exchange(buy(next, 2)))
  assert.ok(accepted.kind === 'accepted' && accepted.step === 2)
  step()
  assert.deepEqual(state(), [5, 8, 3])
})

test('H1-C: reconnect validates the lookup address and the enclosed original independently', (t) => {
  const { ada, host, step, pending, state, outputs } = shop(t)
  const q = buy(ada)
  take(ada.exchange(q))
  const next = take(host.reconnect(q.scope.participantId))
  const query = lookup(next, q)
  for (const phase of ['accepted', 'final']) {
    if (phase === 'final') step()
    for (const change of [
      { roomId: 'elsewhere' },
      { ownerTerm: q.scope.ownerTerm + 1 },
      { generation: q.scope.generation + 1 },
      { session: 'another' },
      { participantId: 'somebody' },
    ]) {
      const scope = { ...q.scope, ...change }
      const code = 'participantId' in change ? 'hosting.authority' : 'hosting.stale'
      denied(next.exchange({ ...query, scope }), code)
      denied(next.exchange({ ...query, request: { ...q, scope } }), code)
      denied(next.exchange({ ...buy(next, 2), scope }), code)
    }
    assert.equal(take(next.exchange(query)).kind, phase)
    assert.equal(pending(), phase === 'accepted' ? 1 : 0)
  }
  assert.deepEqual(state(), [6, 12, 2])
  assert.deepEqual(outputs, [[0, 'supplied', 2]])
})
