// Installed package only. Expected rows are explicit consequences of the
// counter rules, independent of the support report and packet projector.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { hosting, random, runtime, world } from 'everlight-engine'
import { at, emit, entity, fail, ref, seconds, when } from 'everlight-engine/composition'
import { compileHosting, composeRooms, roomFragment, spectatorView } from 'everlight-engine/hosting'
import { compileNetwork, network, replica } from 'everlight-engine/network'

const policy = JSON.parse(readFileSync('counter.json', 'utf8'))
const project = {
  version: 1,
  definitions: [{ id: 'Store', game: policy.game, clock: { source: 'manual', hz: 120 } }],
}
const part = (source, attrs) => roomFragment(source, { version: 1, rooms: [{ id: 'shop', ...attrs }] })
const base = part('base', { world: 'Store', owner: 'worldRuntime' })
const time = part('time', { driver: { kind: 'manual', source: 'manual' } })
const scope = part('view', { publish: { replication: 'shop-v1', after: 'step' }, recovery: 'volatile' })
const rooms = composeRooms(composeRooms(base, time), scope)
const compile = (parts = rooms, ir = policy) => compileHosting(parts, project, { 'shop-v1': ir })
const take = (r) => {
  assert.ok(r.ok, r.error?.code)
  return r.value
}
function denied(result, code) {
  assert.equal(result.ok, false, 'expected rejection ' + code)
  assert.equal(result.error.code, code)
  return result.error
}
function reject(result, code) {
  return denied(result, 'hosting.' + code)
}
const plan = take(compile())
const fields = ['stock', 'cash', 'items', 'unitPrice'].map((name) => ref('Counter', name))
const screen = (view) => fields.map((field) => view.read(field))
const empty = [undefined, undefined, undefined, undefined]

function check(frame, peer, step, cursor, kind, values, restricted = false) {
  const { packet, point } = frame
  const tick = step === 0 ? 0 : 8333
  assert.deepEqual(Object.keys(frame).sort(), ['packet', 'point', 'state'])
  assert.equal(frame.state, 'live')
  assert.deepEqual(point, {
    roomId: 'store',
    ownerTerm: point.ownerTerm,
    generation: point.generation,
    steps: step,
    positionUs: tick,
  })
  for (const n of [point.ownerTerm, point.generation, packet.epoch])
    assert.ok(Number.isSafeInteger(n) && n > 0)
  assert.equal(typeof packet.session, 'string')
  assert.ok(packet.session.length)
  const names =
    peer === 'Ada' && !restricted
      ? ['Counter.stock', 'Counter.cash', 'Counter.items']
      : ['Counter.stock']
  if (values.length) assert.equal(values.length, names.length)
  assert.deepEqual(packet, {
    version: 1,
    session: packet.session,
    peer,
    epoch: packet.epoch,
    processed: 0,
    tick,
    cursor,
    kind,
    ...(kind === 'delta' ? { base: cursor - 1 } : {}),
    fields: values.map((value, i) => ({
      field: names[i],
      value,
      tick,
      ...(kind === 'snapshot' ? { linear: false, writable: false } : {}),
    })),
  })
}
function join(room, seat, peer, restricted = false) {
  const c = take(room.watch(seat, peer))
  assert.deepEqual(Reflect.ownKeys(c).sort(), ['close', 'poll'])
  const view = spectatorView(c)
  assert.deepEqual(screen(view), empty)
  return {
    c,
    view,
    read(step, cursor, kind, values, after = view.after) {
      const frame = take(c.poll(after))
      check(frame, peer, step, cursor, kind, values, restricted)
      assert.equal(take(view.accept(frame)), true)
      assert.deepEqual(view.after, { session: frame.packet.session, epoch: frame.packet.epoch, cursor })
      return frame
    },
  }
}

test('H0-C: installed support report, source paths and game identity agree across entry points', () => {
  assert.equal(realpathSync('node_modules/everlight-engine'), resolve('node_modules/everlight-engine'))
  assert.equal(hosting.compileHosting, compileHosting)
  const reversed = composeRooms(scope, composeRooms(time, base))
  assert.deepEqual(take(compile(reversed)).report, plan.report)
  const [r] = plan.report
  assert.deepEqual(r.checksAtBinding, ['instance', 'generation', 'clock', 'owner'])
  assert.deepEqual(r.publish, { replication: 'shop-v1', after: 'step' })
  assert.deepEqual(r.driver, { kind: 'manual', source: 'manual' })
  assert.deepEqual([r.id, r.world, r.owner, r.recovery], ['shop', 'Store', 'worldRuntime', 'volatile'])
  assert.deepEqual(r.fields, [
    { name: 'Counter.stock', audience: null },
    { name: 'Counter.cash', audience: ['Ada'] },
    { name: 'Counter.items', audience: ['Ada'] },
  ])
  assert.deepEqual(r.contracts, [{ id: 'supply.preview', version: 1 }])
  assert.deepEqual(r.clock, { source: 'manual', mode: 'fixed', hz: 120, scale: 1 })
  assert.deepEqual(
    [r.open, r.attach, r.watch, r.writable, r.recoverable],
    [true, true, true, false, false],
  )
  for (const [key, value, source] of [
    ['owner', 'worldRuntime', 'base'],
    ['driver', { kind: 'virtual', source: 'virtual' }, 'time'],
  ]) {
    const other = part('z', { [key]: value })
    const error = reject(compile(composeRooms(rooms, other)), key)
    assert.deepEqual(reject(compile(composeRooms(other, reversed)), key), error)
    assert.deepEqual(
      [error.path, error.cause.path],
      [
        [source, 'rooms', 0, key],
        ['z', 'rooms', 0, key],
      ],
    )
  }
  const altered = structuredClone(policy)
  altered.game.entities[0].components.find((c) => c.id === 'unitPrice').initial = 5
  const problem = reject(compile(reversed, altered), 'game')
  assert.deepEqual(problem.path, ['project', 'definitions', 0, 'game'])
  assert.deepEqual(problem.cause.path, ['replications', 'shop-v1', 'game'])
})

const address = ({ packet: { session, epoch, cursor } }) => ({ session, epoch, cursor })
for (const mode of ['owned', 'borrowed'])
  test('H0-A/B: ' + mode + ' shop survives missed updates and seat changes', () => {
    // Emitted time is in seconds. The frame position and packet tick are in microseconds.
    const outputs = []
    const onOutput = ({ output }) => outputs.push([output.time, output.name, output.value])
    const opened =
      mode === 'owned' ? take(plan.open('shop', 'store', { seed: 71, onOutput })) : undefined
    const session =
      opened?.session ??
      runtime.run(runtime.from(project, world.instance('store', 'Store', random.seed(71))), { onOutput })
    const live = runtime.host(session)
    const [h] = live.list()
    const room = opened?.room ?? take(plan.attach('shop', 'store', session, h))
    try {
      const ada = join(room, 'a', 'Ada'),
        bo = join(room, 'b', 'Bo')
      const first = ada.read(0, 1, 'snapshot', [8, 20, 0])
      assert.deepEqual(bo.read(0, 1, 'snapshot', [8]).point, first.point)
      const buy = (n) => live.post(h, 'purchaseItem', n, live.entity(h, 'Counter'))
      buy(2)
      const pending = live.snapshot(h)
      assert.equal(live.inspect(h).pending, 1)
      const extra = join(room, 'extra', 'Ada')
      for (let i = 1; i <= 10; i++) check(take(extra.c.poll()), 'Ada', 0, i, 'snapshot', [8, 20, 0])
      extra.c.close()
      assert.deepEqual(live.snapshot(h), pending)
      assert.deepEqual(outputs, [])
      live.step(h)
      assert.deepEqual(outputs, [[0, 'supplied', 2]])
      for (const [viewer, values] of [
        [ada, [6, 12, 2]],
        [bo, [6]],
      ]) {
        const after = viewer.read(1, 2, 'delta', values)
        assert.deepEqual(after.point, { ...first.point, steps: 1, positionUs: 8333 })
        viewer.read(1, 3, 'delta', [])
        viewer.read(1, 4, 'snapshot', values, { ...viewer.view.after, cursor: 999 })
      }
      assert.deepEqual(screen(ada.view), [6, 12, 2, undefined])
      assert.deepEqual(screen(bo.view), [6, undefined, undefined, undefined])
      check(first, 'Ada', 0, 1, 'snapshot', [8, 20, 0])
      const dropped = take(ada.c.poll(ada.view.after))
      const gap = take(ada.c.poll(address(dropped)))
      check(gap, 'Ada', 1, 6, 'delta', [])
      reject(ada.view.accept(gap), 'baseline')
      assert.equal(ada.view.after.cursor, 4)
      const recovered = ada.read(1, 7, 'snapshot', [6, 12, 2])
      assert.equal(take(ada.view.accept(dropped)), false)
      const guest = join(room, 'a', 'Bo')
      assert.deepEqual(screen(ada.view), empty)
      reject(guest.view.accept(recovered), 'stale')
      guest.read(1, 1, 'snapshot', [6], address(recovered))
      assert.deepEqual(screen(guest.view), [6, undefined, undefined, undefined])
      const renewed = join(room, 'a', 'Ada')
      reject(renewed.view.accept(recovered), 'stale')
      renewed.read(1, 1, 'snapshot', [6, 12, 2], address(recovered))
      renewed.c.close()
      bo.c.close()
      assert.equal(room.count(), 0)
      assert.deepEqual(
        fields.map((f) => live.read(h, f)),
        [6, 12, 2, 4],
      )
      take(room.close())
      take(room.close())
      if (opened) assert.throws(() => runtime.host(session), /runtime\.closed/)
      else {
        buy(1)
        live.step(h)
        assert.deepEqual(
          fields.map((f) => live.read(h, f)),
          [5, 8, 3, 4],
        )
        assert.deepEqual(outputs, [
          [0, 'supplied', 2],
          [8333 / 1e6, 'supplied', 1],
        ])
      }
    } finally {
      runtime.close(session)
    }
  })

test('H0-A/B: a new generation can narrow the same peer without inheriting a seat', () => {
  const { room, session } = take(plan.open('shop', 'store', { seed: 71 }))
  try {
    const live = runtime.host(session)
    const ada = join(room, 'a', 'Ada')
    const first = ada.read(0, 1, 'snapshot', [8, 20, 0])
    const next = live.reset(live.list()[0])
    live.start(next)
    reject(ada.c.poll(), 'stale')
    assert.deepEqual(screen(ada.view), empty)
    const narrow = structuredClone(policy)
    narrow.fields.splice(1)
    narrow.contracts[0].version++
    const replacement = take(take(compile(rooms, narrow)).attach('shop', 'store', session, next))
    take(room.close())
    const restricted = join(replacement, 'a', 'Ada', true)
    reject(restricted.view.accept(first), 'stale')
    const row = restricted.read(0, 1, 'snapshot', [8], address(first))
    assert.notEqual(row.point.generation, first.point.generation)
    assert.notEqual(row.point.ownerTerm, first.point.ownerTerm)
    assert.deepEqual(screen(restricted.view), [8, undefined, undefined, undefined])
    take(replacement.close())
    live.step(next)
  } finally {
    runtime.close(session)
  }
})

test('H0-B/D: a v1 player receipt and pending command remain isolated from the spectator', () => {
  const server = compileNetwork(policy).server('store', { seed: 71 })
  const { room } = take(plan.open('shop', 'store', { seed: 71 }))
  try {
    const player = replica('Ada')
    take(player.accept(take(server.join('Ada'))))
    const request = take(player.act('buy', 2))
    const receipt = take(server.exchange('Ada', request))
    assert.deepEqual([receipt.tick, receipt.result.ok], [0, true])
    const saved = server.snapshot()
    const ada = join(room, 'a', 'Ada')
    ada.read(0, 1, 'snapshot', [8, 20, 0])
    for (const msg of [request, player.confirm(request), { kind: 'step' }, { kind: 'post' }])
      reject(ada.c.poll(msg), 'authority')
    ada.read(0, 2, 'delta', [])
    assert.deepEqual(server.snapshot(), saved)
    assert.deepEqual(player.pending(), [request])
    assert.deepEqual(take(server.exchange('Ada', request)), receipt)
    assert.deepEqual(take(server.exchange('Ada', player.confirm(request))).receipt, receipt)
    assert.deepEqual(player.pending(), [request])
    take(player.accept(take(server.frame('Ada', player.cursor))))
    assert.deepEqual(player.pending(), [])
    assert.deepEqual(screen(player), [6, 12, 2, undefined])
    assert.deepEqual(screen(ada.view), [8, 20, 0, undefined])
  } finally {
    take(room.close())
    server.dispose()
  }
})

test('H1: installed v2 room separates acceptance from settlement and recovers a lost reply', () => {
  const timing = part('orders', { commands: { version: 2, boundary: 'beforeStep', history: 2 } })
  const timed = take(compile(composeRooms(rooms, timing)))
  const outputs = []
  const { room, session } = take(
    timed.open('shop', 'store', { seed: 71, onOutput: ({ output }) => outputs.push(output.value) }),
  )
  try {
    const { commands } = room
    const live = runtime.host(session)
    const [store] = live.list()
    const ada = take(commands.join('left', 'Ada'))
    const bo = join(room, 'right', 'Bo')
    const { scope, epoch } = ada
    const request = { kind: 'submit', version: 2, scope, epoch, sequence: 1, id: 'buy', value: 2 }
    const accepted = take(ada.exchange(request))
    assert.equal(accepted.kind, 'accepted')
    assert.deepEqual(take(ada.exchange(structuredClone(request))), accepted)
    assert.equal(live.read(store, fields[1]), 20)
    bo.read(0, 1, 'snapshot', [8])
    live.step(store)
    const next = take(commands.reconnect(scope.participantId))
    reject(ada.exchange(request), 'stale')
    const lookup = { kind: 'lookup', version: 2, scope, epoch: next.epoch, request }
    assert.deepEqual(take(next.exchange(lookup)), {
      kind: 'final',
      status: 'applied',
      version: 2,
      scope,
      epoch: 2,
      sequence: 1,
      requestEpoch: 1,
      step: 1,
      point: { steps: 1, positionUs: 8333 },
      inputUs: 0,
    })
    assert.deepEqual(take(commands.inspect(scope.participantId)), {
      acceptedThrough: 1,
      finalizedThrough: 1,
      halted: false,
      retained: [{ sequence: 1, step: 1, order: 1 }],
    })
    bo.read(1, 2, 'delta', [6])
    join(room, 'left', 'Ada').read(1, 1, 'snapshot', [6, 12, 2])
    assert.deepEqual(outputs, [2])
  } finally {
    take(room.close())
  }
})

// Compare public observations with a hand-written price table. A raw second
// post is the negative control for a transport retry that became a new order.
function manual(quantities) {
  const outputs = []
  const session = runtime.run(runtime.from(project, world.instance('store', 'Store', random.seed(71))), {
    onOutput: ({ output }) => outputs.push([output.time, output.name, output.value]),
  })
  try {
    const live = runtime.host(session)
    const [h] = live.list()
    for (const n of quantities) live.post(h, 'purchaseItem', n, live.entity(h, 'Counter'))
    assert.deepEqual(
      fields.map((f) => live.read(h, f)),
      [8, 20, 0, 4],
    )
    assert.deepEqual(outputs, [])
    live.step(h)
    assert.equal(live.inspect(h).elapsed, 8333)
    return { state: fields.slice(0, 3).map((f) => live.read(h, f)), outputs }
  } finally {
    runtime.close(session)
  }
}

function immediate(quantities, outcomes) {
  const outputs = []
  const server = compileNetwork(policy).server('store', {
    seed: 71,
    onEmit: (o) => outputs.push([o.time, o.name, o.value]),
  })
  try {
    const { session, epoch } = take(server.join('Ada'))
    const requests = quantities.map((value, i) => ({
      kind: 'act',
      version: 1,
      session,
      epoch,
      sequence: i + 1,
      id: 'buy',
      value,
    }))
    const send = (q) => take(server.exchange('Ada', q))
    const receipts = requests.map((q, i) => {
      const receipt = send(q)
      assert.equal(receipt.kind, 'receipt')
      assert.equal(receipt.tick, 0)
      assert.equal(receipt.sequence, i + 1)
      assert.equal(receipt.result.ok ? 'applied' : receipt.result.error.code, outcomes[i])
      assert.deepEqual(send(q), receipt)
      return receipt
    })
    const next = take(server.join('Ada'))
    for (const [i, request] of requests.entries()) {
      const reply = send({ kind: 'confirm', version: 1, session, epoch: next.epoch, request })
      assert.equal(reply.kind, 'confirmation')
      assert.deepEqual(reply.receipt, receipts[i])
      denied(server.exchange('Ada', request), 'network.epoch')
    }
    return { state: fields.slice(0, 3).map((f) => server.read(f)), outputs }
  } finally {
    server.dispose()
  }
}

function openOrders(t, { sale = policy, hz = 120, history = 3 } = {}) {
  const timing = part('orders', { commands: { version: 2, boundary: 'beforeStep', history } })
  const source = {
    version: 1,
    definitions: [{ id: 'Store', game: sale.game, clock: { source: 'manual', hz } }],
  }
  const orders = take(compileHosting(composeRooms(rooms, timing), source, { 'shop-v1': sale }))
  const outputs = []
  const { room, session } = take(
    orders.open('shop', 'store', {
      seed: 71,
      onOutput: ({ output: o }) => outputs.push([o.time, o.name, o.value]),
    }),
  )
  t.after(() => take(room.close()))
  const live = runtime.host(session)
  const [h] = live.list()
  const host = room.commands
  const ada = take(host.join('left', 'Ada'))
  return { room, live, h, host, ada, outputs }
}
const submit = ({ scope, epoch }, sequence = 1, value = 2) => ({
  kind: 'submit',
  version: 2,
  scope,
  epoch,
  sequence,
  id: 'buy',
  value,
})
const find = (client, request) =>
  client.exchange({ kind: 'lookup', version: 2, scope: client.scope, epoch: client.epoch, request })

for (const { quantities, state, outcomes, delivered } of [
  { quantities: [2], state: [6, 12, 2], outcomes: ['applied'], delivered: [2] },
  {
    quantities: [3, 3, 1],
    state: [4, 4, 4],
    outcomes: ['applied', 'supply.insufficient', 'applied'],
    delivered: [3, 1],
  },
])
  test('H1-A/B: installed hand calculation, manual, v1 and v2 agree for ' + quantities, (t) => {
    const expected = { state, outputs: delivered.map((n) => [0, 'supplied', n]) }
    assert.deepEqual(manual(quantities), expected)
    assert.deepEqual(immediate(quantities, outcomes), expected)
    if (quantities.length === 1) {
      const doubled = manual([2, 2])
      assert.deepEqual(doubled, {
        state: [4, 4, 4],
        outputs: [
          [0, 'supplied', 2],
          [0, 'supplied', 2],
        ],
      })
      assert.notDeepEqual(doubled, expected)
    }
    const { room, live, h, host, ada, outputs } = openOrders(t)
    const buyer = join(room, 'left', 'Ada')
    const bo = join(room, 'right', 'Bo')
    const start = buyer.read(0, 1, 'snapshot', [8, 20, 0])
    assert.deepEqual(bo.read(0, 1, 'snapshot', [8]).point, start.point)
    const orders = quantities.map((n, i) => submit(ada, i + 1, n))
    for (const q of orders) {
      const r = take(ada.exchange(q))
      assert.equal(r.kind, 'accepted')
      assert.equal(r.step, 1)
      assert.deepEqual(take(ada.exchange(structuredClone(q))), r)
      assert.deepEqual(take(find(ada, q)), r)
    }
    assert.equal(live.inspect(h).pending, orders.length)
    join(room, 'extra', 'Ada').read(0, 1, 'snapshot', [8, 20, 0])
    assert.deepEqual(outputs, [])
    live.step(h)
    const frame = buyer.read(1, 2, 'delta', state)
    assert.deepEqual(frame.point, { ...start.point, steps: 1, positionUs: 8333 })
    assert.deepEqual(bo.read(1, 2, 'delta', [state[0]]).point, frame.point)
    assert.deepEqual(screen(bo.view), [state[0], undefined, undefined, undefined])
    assert.deepEqual({ state: screen(buyer.view).slice(0, 3), outputs }, expected)
    const settled = orders.map((q) => take(ada.exchange(q)))
    const next = take(host.reconnect(ada.scope.participantId))
    assert.deepEqual(screen(buyer.view), empty)
    for (const [i, q] of orders.entries()) {
      const r = settled[i]
      assert.deepEqual(
        [r.kind, r.sequence, r.inputUs, r.point],
        ['final', i + 1, 0, { steps: 1, positionUs: 8333 }],
      )
      assert.equal(r.status === 'rejected' ? r.code : r.status, outcomes[i])
      assert.deepEqual(take(find(next, q)), { ...r, epoch: 2 })
    }
    assert.deepEqual(outputs, expected.outputs)
    assert.equal(live.inspect(h).pending, 0)
  })

test('H1-B/C: a lost write, reconnect and replacement never change the owner of a pending slot', (t) => {
  const { room, live, h, host, ada, outputs } = openOrders(t, { history: 2 })
  const id = ada.scope.participantId
  const lost = submit(ada)
  ada.close() // delivery dropped before first admission
  const next = take(host.reconnect(id))
  assert.equal(take(find(next, lost)).kind, 'notAccepted')
  const q = submit(next)
  const bo = take(host.join('right', 'Bo'))
  const guest = join(room, 'right', 'Bo')
  guest.read(0, 1, 'snapshot', [8])
  for (const [client, message, code] of [
    [ada, lost, 'hosting.stale'],
    [bo, submit(bo), 'network.authority'],
    [next, submit(next, 2), 'network.order'],
    [next, { ...q, target: 'Counter' }, 'schema.invalid'],
    [next, { ...q, value: 4 }, 'network.argument'],
  ]) {
    denied(client.exchange(message), code)
    assert.deepEqual(take(host.inspect(client.scope.participantId)), {
      acceptedThrough: 0,
      finalizedThrough: 0,
      halted: false,
      retained: [],
    })
    assert.equal(live.inspect(h).pending, 0)
  }
  take(next.exchange(q))
  denied(next.exchange({ ...q, value: 1 }), 'network.conflict')
  live.step(h)
  guest.read(1, 2, 'delta', [6])
  const former = join(room, 'left', 'Ada')
  former.read(1, 1, 'snapshot', [6, 12, 2])
  const queued = [submit(next, 2), submit(next, 3)]
  for (const request of queued) take(next.exchange(request))
  const resumed = take(host.reconnect(id))
  for (const request of queued) assert.equal(take(find(resumed, request)).kind, 'accepted')
  assert.deepEqual(screen(former.view), empty)
  const replacement = take(host.join('left', 'Ada'))
  const reader = take(host.history(id))
  reject(resumed.exchange(queued[0]), 'stale')
  reject(find(replacement, q), 'authority')
  assert.equal(take(find(reader, q)).status, 'applied')
  take(replacement.exchange(submit(replacement, 1, 1)))
  assert.deepEqual(take(host.inspect(replacement.scope.participantId)).retained, [
    { sequence: 1, step: 2, order: 3 },
  ])
  live.step(h)
  assert.equal(take(find(reader, q)).kind, 'expired')
  for (const request of queued) {
    const r = take(find(reader, request))
    assert.deepEqual(
      [r.status, r.code, r.point, 'inputUs' in r],
      ['cancelled', 'hosting.cancelled', { steps: 2, positionUs: 16667 }, false],
    )
    reject(find(replacement, request), 'authority')
  }
  assert.deepEqual(outputs, [
    [0, 'supplied', 2],
    [0.008333, 'supplied', 1],
  ])
  assert.deepEqual(
    fields.map((f) => live.read(h, f)),
    [5, 8, 3, 4],
  )
  take(host.reconnect(bo.scope.participantId))
  assert.deepEqual(screen(guest.view), empty)
  const publicFrame = take(take(room.watch('right', 'Bo')).poll())
  assert.equal(publicFrame.packet.kind, 'snapshot')
  assert.deepEqual(
    publicFrame.packet.fields.map((f) => [f.field, f.value]),
    [['Counter.stock', 5]],
  )
})

for (const faultMs of [20, 120, null])
  test(
    'H1-D: only closed purchases and payments survive ' +
      (faultMs === null ? 'observer failure' : 'a fault at ' + faultMs + ' ms'),
    (t) => {
      const sale = network(
        policy,
        entity(
          'Clock',
          when(at(seconds(0.01)), emit('paid', 1)),
          when(at(seconds(0.11)), emit('paid', 2)),
          ...(faultMs === null ? [] : [when(at(seconds(faultMs / 1000)), fail('payment.stop'))]),
        ),
      )
      const { live, h, room, host, ada, outputs } = openOrders(t, { sale, hz: 10 })
      const viewer = take(room.watch('viewer', 'Ada'))
      const payments = []
      live.subscribe(h, () => {
        throw Error('observer unavailable')
      })
      live.subscribe(h, ({ output }) => {
        if (output.name === 'paid') payments.push(output.value)
      })
      const closed = faultMs === 20 ? 0 : faultMs === 120 ? 1 : 2
      const submitted = []
      for (let sequence = 1; sequence <= 2; sequence++) {
        const q = submit(ada, sequence)
        submitted.push(q)
        take(ada.exchange(q))
        if (sequence > closed) {
          assert.throws(() => live.step(h), /payment.stop/)
          reject(ada.exchange(q), 'halted')
          assert.throws(() => live.step(h), /world.transition/)
          break
        }
        live.step(h)
        assert.equal(take(ada.exchange(q)).status, 'applied')
      }
      const ledger = take(host.inspect(ada.scope.participantId))
      assert.deepEqual(
        [ledger.acceptedThrough, ledger.finalizedThrough, ledger.halted],
        [submitted.length, closed, closed < 2],
      )
      const current = take(host.reconnect(ada.scope.participantId))
      for (const q of submitted) {
        const reply = take(find(current, q))
        if (q.sequence > closed) assert.equal(reply.kind, 'unknown')
        else {
          assert.equal(reply.status, 'applied')
          assert.equal(reply.inputUs, 100000 * (q.sequence - 1))
          assert.deepEqual(reply.point, { steps: q.sequence, positionUs: 100000 * q.sequence })
        }
      }
      const { state, point, packet } = take(viewer.poll())
      assert.equal(state, closed < 2 ? 'halted' : 'live')
      assert.deepEqual(
        [point.steps, point.positionUs, packet.tick],
        [closed, closed * 100000, closed * 100000],
      )
      assert.deepEqual(
        packet.fields.map((f) => f.value),
        [
          [8, 20, 0],
          [6, 12, 2],
          [4, 4, 4],
        ][closed],
      )
      assert.deepEqual(
        outputs,
        [
          [0, 'supplied', 2],
          [0.01, 'paid', 1],
          [0.1, 'supplied', 2],
          [0.11, 'paid', 2],
        ].slice(0, closed * 2),
      )
      // Attempted emissions include the failed step. Only the observers above
      // can tell us whether a payment actually escaped.
      assert.equal(live.profile(h).outputs, submitted.length * 2)
      assert.deepEqual(payments, [1, 2].slice(0, closed))
      assert.equal(live.diagnostics().filter((d) => d.code === 'world.observer').length, closed * 2)
    },
  )

test('H2-A: the packaged group replays both stores without exposing session or clock to players', () => {
  const setup = (source) => {
    const type = part('mode', { driver: { kind: source, source } })
    const orders = part('orders', {
      commands: { version: 2, boundary: 'beforeStep', history: 8 },
      timing: { seats: ['left'] },
    })
    const project = {
      version: 1,
      definitions: [{ id: 'Store', game: policy.game, clock: { source, hz: 120 } }],
    }
    const linked = take(
      compileHosting(composeRooms(base, scope, type, orders), project, { 'shop-v1': policy }),
    )
    return take(linked.openGroup(['A', 'B'].map((roomId) => ({ roomId, type: 'shop', seed: 71 }))))
  }
  const live = setup('virtual')
  let tapes
  try {
    const buyers = ['A', 'B'].map((id) => {
      const room = take(live.room(id))
      assert.equal('session' in room, false)
      const client = take(room.commands.join('left', 'Ada'))
      assert.deepEqual(Object.keys(client).sort(), ['close', 'epoch', 'exchange', 'scope'])
      const request = submit(client)
      assert.equal(take(client.exchange(request)).step, 1)
      return { client, request, room }
    })
    const sample = { seq: 1, source: 'virtual', atUs: 100000 }
    const first = take(live.sample(sample, { maxSteps: 2 }))
    assert.deepEqual(
      first.rooms.map((r) => r.steps),
      [1, 1],
    )
    assert.deepEqual(take(live.sample(sample)), first)
    assert.deepEqual(
      take(live.drain()).rooms.map((r) => r.steps),
      [12, 12],
    )
    tapes = buyers.map(({ client, request, room }) => {
      const resumed = take(room.commands.reconnect(client.scope.participantId))
      const verdict = take(find(resumed, request))
      assert.equal(verdict.status, 'applied')
      assert.equal(verdict.inputUs, 0)
      const watch = take(room.watch('left', 'Ada'))
      const view = spectatorView(watch)
      take(view.accept(take(watch.poll())))
      assert.deepEqual(screen(view), [6, 12, 2, undefined])
      return JSON.parse(JSON.stringify(take(room.control.record())))
    })
  } finally {
    take(live.close())
  }
  const playback = setup('manual')
  try {
    for (const tape of tapes) {
      const room = take(playback.room(tape.roomId))
      const result = take(room.control.replay(tape))
      assert.equal(result.steps.length, 12)
      assert.deepEqual(result.steps.at(-1).values, [6, 12, 2])
      assert.deepEqual(
        result.steps.flatMap((s) => s.outputs.map((o) => [o.name, o.value])),
        [['supplied', 2]],
      )
    }
  } finally {
    take(playback.close())
  }
})
