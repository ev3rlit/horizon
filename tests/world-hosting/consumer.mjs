// Installed package only. Expected rows are explicit consequences of the
// counter rules, independent of the support report and packet projector.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { hosting, random, runtime, world } from 'everlight-engine'
import { ref } from 'everlight-engine/composition'
import { compileHosting, composeRooms, roomFragment, spectatorView } from 'everlight-engine/hosting'
import { compileNetwork, replica } from 'everlight-engine/network'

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
function reject(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'hosting.' + code)
  return result.error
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
