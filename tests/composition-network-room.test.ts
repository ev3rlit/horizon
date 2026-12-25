import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  after,
  at,
  reject,
  sequence,
  component,
  derive,
  gameTick,
  emit,
  entity,
  event,
  increment,
  issue,
  ok,
  ref,
  seconds,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { command } from '../packages/engine/src/domains'
import { memoryStore, type Entry, type SaveStore } from '../packages/engine/src/persistence'
import {
  compileNetwork,
  grant,
  network,
  remote,
  replica,
  replicate,
  serverOnly,
  type Room,
} from '../packages/engine/src/network'
import { cash, counter, items, stock } from './network-counter'

function value<T>(outcome: Result<T>): T {
  assert.ok(outcome.ok, JSON.stringify(outcome))
  return outcome.value
}
function code(outcome: Result<unknown>, expected: string) {
  assert.ok(!outcome.ok)
  assert.equal(outcome.error.code, expected)
  return outcome.error
}
async function connect(host: Room, id = 'Ada') {
  const player = replica(id)
  const link = remote(player, (m) => host.exchange(id, m))
  value(await link.join())
  return { player, link }
}

test('Restoring a room recovers state, private receipts and unacknowledged outputs as a unit, but never reopens old connections', async () => {
  const store = memoryStore()
  const rooms = compileNetwork(counter()).rooms(store)
  code(await rooms.resume('docks'), 'save.missing')
  const first = value(await rooms.create('docks'))
  code(await rooms.create('docks'), 'save.conflict')
  const { player, link } = await connect(first)
  const buy = value(player.act('buy', 3))
  const paid = value(await link.send(buy))
  assert.equal(first.revision, 2)
  assert.equal(first.read(cash), 8)
  assert.deepEqual(value(await link.send(buy)), paid)
  assert.equal(first.revision, 2)
  const refused = value(player.act('buy', 3))
  const original = value(await link.send(refused))
  code(original.result, 'supply.insufficient')
  assert.equal(first.revision, 3)
  const outbox = first.outbox()
  assert.deepEqual(
    outbox.map((o) => [o.revision, o.index, o.output.name, o.output.value]),
    [[2, 0, 'supplied', 3]],
  )
  assert.ok(Object.isFrozen(outbox[0].output))
  await first.close()
  code(await link.confirm(buy), 'network.closed')
  const restored = value(await rooms.resume('docks'))
  assert.notEqual(restored.session, first.session)
  assert.equal(restored.revision, 4)
  assert.deepEqual(restored.outbox(), outbox)
  const { player: ada, link: current } = await connect(restored)
  const { player: bo, link: other } = await connect(restored, 'Bo')
  assert.equal(ada.read(cash), 8)
  assert.equal(ada.read(items), 3)
  assert.equal(ada.processed, 2)
  assert.equal(bo.read(stock), 5)
  assert.equal(bo.read(cash), undefined)
  assert.equal(bo.processed, 0)
  code(await other.confirm(buy), 'network.authority')
  code(await restored.exchange('Ada', buy), 'network.epoch')
  assert.deepEqual(value(await current.confirm(buy)), paid)
  assert.deepEqual(value(await current.confirm(refused)), original)
  assert.equal(restored.revision, 4)
  const second = value(ada.act('buy', 2))
  assert.equal(second.sequence, 3)
  assert.ok(value(await current.send(second)).result.ok)
  assert.equal(restored.read(cash), 0)
  code(await restored.acknowledge(99), 'network.ack')
  assert.equal(value(await restored.acknowledge(2)), 6)
  assert.equal(value(await restored.acknowledge(2)), 6)
  assert.equal(restored.outbox().length, 1)
  await restored.close()
  const again = value(await rooms.resume('docks'))
  assert.deepEqual(
    again.outbox().map((x) => [x.revision, x.output.value]),
    [[5, 2]],
  )
  assert.equal(again.read(items), 5)
  await again.acknowledge(5)
  await again.close()
  const final = value(await rooms.resume('docks'))
  assert.deepEqual(final.outbox(), [])
  await final.close()
})

test('Pending writes stay private. The server detaches queued command bodies, orders polls, and waits for accepted work at close', async () => {
  const memory = memoryStore()
  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const started = deferred(),
    release = deferred()
  const store: SaveStore = {
    read: memory.read,
    async write(key, expected, text) {
      if (expected === 1) {
        started.resolve()
        await release.promise
      }
      return memory.write(key, expected, text)
    },
  }
  const rooms = compileNetwork(counter()).rooms(store)
  const host = value(await rooms.create('road'))
  const { player } = await connect(host)
  const one = value(player.act('buy', 2)),
    two = value(player.act('buy', 1))
  const committed = host.exchange('Ada', one)
  await started.promise
  const mutable = { ...two }
  const next = host.exchange('Ada', mutable)
  mutable.value = 3
  const query = host.exchange('Ada', player.poll())
  const closed = host.close()
  assert.equal(host.read(cash), 20)
  assert.deepEqual(host.outbox(), [])
  assert.equal(host.revision, 1)
  code(await host.exchange('Ada', player.poll()), 'network.closed')
  release.resolve()
  assert.equal(value(await committed).kind, 'receipt')
  assert.equal(value(await next).kind, 'receipt')
  const update = value(await query)
  assert.equal(update.kind, 'delta')
  value(player.accept(update))
  assert.equal(player.read(items), 3)
  assert.equal(player.read(cash), 8)
  await closed
  assert.equal(host.revision, 3)
  const current = value(await rooms.resume('road'))
  assert.equal(current.read(cash), 8)
  assert.deepEqual(
    current.outbox().map((x) => x.output.value),
    [2, 1],
  )
  await current.close()
})

test('Storage loss before or after the write never publishes a tentative receipt. The reopened owner resolves the uncertainty', async () => {
  for (const lost of ['before', 'after', 'wrongRevision'] as const) {
    const memory = memoryStore()
    const flaky: SaveStore = {
      read: memory.read,
      async write(key, expected, text) {
        if (expected !== 1) return memory.write(key, expected, text)
        if (lost !== 'before') value(await memory.write(key, expected, text))
        if (lost === 'wrongRevision') return ok(81)
        throw Error('private database details 5149')
      },
    }
    const plan = compileNetwork(counter())
    const initial = value(await plan.rooms(flaky).create('slope'))
    const { player, link } = await connect(initial)
    const command = value(player.act('buy', 2))
    const failure = code(await link.send(command), 'network.storage')
    assert.doesNotMatch(JSON.stringify(failure), /private|5149|cash|Counter/)
    assert.equal(initial.revision, 1)
    code(await link.sync(), 'network.closed')
    await initial.close()
    const current = value(await plan.rooms(memory).resume('slope'))
    const { link: newLink, player: fresh } = await connect(current)
    const checked = await newLink.confirm(command)
    if (lost === 'before') {
      code(checked, 'network.unprocessed')
      assert.equal(fresh.read(cash), 20)
      assert.deepEqual(current.outbox(), [])
    } else {
      assert.equal(value(checked).result.ok, true)
      assert.equal(fresh.read(cash), 12)
      assert.equal(current.outbox().length, 1)
    }
    await current.close()
  }
})

test('A competing owner fences the previous writer and no speculative transfer or old message reaches the live state', async () => {
  const rooms = compileNetwork(counter()).rooms(memoryStore())
  const first = value(await rooms.create('depot'))
  const { player, link } = await connect(first)
  const next = value(await rooms.resume('depot'))
  const lost = value(player.act('buy', 1))
  code(await link.send(lost), 'network.storage')
  code(await link.sync(), 'network.closed')
  const current = await connect(next)
  code(await current.link.confirm(lost), 'network.unprocessed')
  assert.equal(next.read(cash), 20)
  assert.equal(next.revision, 2)
  assert.deepEqual(next.outbox(), [])
  await first.close()
  await next.close()
})

test('Scheduled work survives handoff, and a stored phase boundary never repeats an earlier output', async () => {
  const n = ref('Car', 'arrivals')
  const plan = compileNetwork(
    network(
      entity(
        'Car',
        component('arrivals', 0),
        when(event('go'), emit('depart'), after(seconds(2), increment('arrivals', 1), emit('arrive'))),
      ),
      command('leave', 'go', 'Car'),
      grant('Ada', 'leave'),
      replicate(n, serverOnly()),
    ),
  )
  const rooms = plan.rooms(memoryStore())
  const start = value(await rooms.create('ferry', { inputs: [{ at: 0, event: 'go', entity: 'Car' }] }))
  assert.deepEqual(
    start.outbox().map((x) => x.output.name),
    ['depart'],
  )
  value(await start.advanceTo(1))
  value(await start.acknowledge(1))
  await start.close()
  const mid = value(await rooms.resume('ferry'))
  assert.equal(mid.tick, 1e6)
  assert.deepEqual(mid.outbox(), [])
  value(await mid.advanceTo(2))
  const atTwo = mid.snapshot()
  assert.equal(mid.read(n), 1)
  assert.deepEqual(
    mid.outbox().map((x) => x.output.name),
    ['arrive'],
  )
  await mid.close()
  const end = value(await rooms.resume('ferry'))
  assert.deepEqual(end.snapshot(), atTwo)
  value(await end.advanceTo(4))
  assert.equal(end.read(n), 1)
  assert.deepEqual(
    end.outbox().map((x) => x.output.name),
    ['arrive'],
  )
  await end.close()
})

test('A saved room must match its slot, revision, network policy, receipt identity, tick and original snapshot', async () => {
  let entry: Entry | undefined
  const captured: SaveStore = {
    read: () => ok(entry ?? null),
    write(_key, expected, text) {
      entry = { revision: expected + 1, text }
      return ok(entry.revision)
    },
  }
  const rooms = compileNetwork(counter()).rooms(captured)
  const run = value(await rooms.create('camp'))
  const { link, player } = await connect(run)
  value(await link.send(value(player.act('buy', 2))))
  await run.close()
  const saved = entry!
  for (const [key, newValue] of [
    ['slot', 'foreign'],
    ['revision', 12],
    ['snapshot.tick', -1],
    ['history.0.deliveries.0.receipt.peer', 'Bo'],
    ['history.0.deliveries.0.receipt.tick', 1],
    ['history.0.deliveries.0.receipt.sequence', 2],
    ['history.0.deliveries.0.command.value', -99],
    ['history.0.deliveries.0.receipt.result', { ok: false, error: issue('internal.secret') }],
    ['outbox.0.revision', 20],
    ['outbox.0.index', 1],
    ['policy.grants.0.peer', 'Bo'],
  ] as const) {
    const doc = JSON.parse(saved.text)
    const parts = key.split('.')
    const leaf = parts.pop()!
    parts.reduce((node, part) => node[part], doc)[leaf] = newValue
    entry = { ...saved, text: JSON.stringify(doc) }
    const result = await rooms.resume('camp')
    assert.ok(!result.ok, key)
    assert.equal(result.error.phase, 'validation', key)
    assert.equal(entry.revision, 2)
  }
})

test('The outbox limit rolls back a whole candidate, including its delivery number, so the original request can be retried after draining', async () => {
  const count = ref('Siren', 'count')
  const plan = compileNetwork(
    network(
      entity(
        'Siren',
        component('count', 0),
        when(event('sound'), increment('count', 1)),
        Array.from({ length: 64 }, () =>
          when(
            event('sound'),
            Array.from({ length: 64 }, () => emit('chime')),
          ),
        ),
      ),
      command('ring', 'sound', 'Siren'),
      grant('Ada', 'ring'),
      replicate(count, serverOnly()),
    ),
  )
  const rooms = plan.rooms(memoryStore())
  const host = value(await rooms.create('bells'))
  const { player, link } = await connect(host)
  const first = value(player.act('ring'))
  assert.ok(value(await link.send(first)).result.ok)
  assert.equal(host.outbox().length, 4096)
  const pending = value(player.act('ring'))
  const full = code(await link.send(pending), 'network.outboxFull')
  assert.deepEqual(full.context, { committed: false })
  assert.equal(host.read(count), 1)
  assert.equal(host.revision, 2)
  code(await link.confirm(pending), 'network.unprocessed')
  value(await host.acknowledge(2))
  assert.ok(value(await link.send(pending)).result.ok)
  assert.deepEqual([host.read(count), host.outbox().length], [2, 4096])
  await host.close()
  const next = value(await rooms.resume('bells'))
  assert.equal(next.outbox()[4095].index, 4095)
  assert.equal(next.outbox()[4095].revision, 4)
  await next.close()
})

test('Room archives, receipts and independent peers distinguish adjacent integer ticks sharing the same second value', async () => {
  const current = ref('Stage', 'elapsed')
  const program = compileNetwork(
    network(
      entity('Stage', derive('elapsed', gameTick()), when(event('mark'), emit('stamp', gameTick()))),
      command('mark', 'mark', 'Stage'),
      grant('Ada', 'mark'),
      replicate(current, serverOnly()),
    ),
  )
  const rooms = program.rooms(memoryStore())
  const first = value(await rooms.create('clock'))
  const left = Number.MAX_SAFE_INTEGER - 86400e6 - 2
  assert.equal(left / 1e6, (left + 1) / 1e6)
  assert.equal(value(await first.advanceToTick(left)), left)
  const { player, link } = await connect(first)
  assert.equal(player.tick, left)
  assert.equal(player.read(current), left)
  const receipt = value(await link.send(value(player.act('mark'))))
  assert.equal(receipt.tick, left)
  assert.equal(first.outbox()[0].output.value, left)
  const revision = first.revision
  code(await first.advanceToTick(left + 3), 'runtime.time')
  assert.equal(first.revision, revision)
  await first.close()
  const loaded = value(await rooms.resume('clock'))
  assert.equal(loaded.tick, left)
  assert.equal(loaded.read(current), left)
  assert.equal(value(await loaded.advanceToTick(left + 1)), left + 1)
  const { player: late } = await connect(loaded, 'Bo')
  assert.equal(late.tick, left + 1)
  assert.equal(late.read(current), left + 1)
  assert.equal(loaded.archive().snapshot.tick, left + 1)
  await loaded.close()
})

test('Failed host operations persist only the consumed part of a step, including scheduled failures and earlier output', async () => {
  const n = ref('Gate', 'count')
  const plan = compileNetwork(
    network(
      entity(
        'Gate',
        component('count', 0),
        when(event('refuse'), reject('gate.closed')),
        when(event('use'), sequence(increment('count', 1), emit('moved'), reject('gate.stuck'))),
        when(at(seconds(1)), reject('gate.busy')),
      ),
      replicate(n, serverOnly()),
    ),
  )
  const store = memoryStore()
  let writes = 0
  const rooms = plan.rooms({
    read: (...args) => store.read(...args),
    write: (...args) => {
      writes++
      return store.write(...args)
    },
  })
  const first = value(await rooms.create('checkpoint', { inputs: [{ event: 'refuse', at: 1 }] }))
  const initial = first.archive()
  code(await first.advanceTo(-1), 'runtime.time')
  code(await first.send('refuse'), 'gate.closed')
  code(await first.send('other'), 'input.event')
  assert.equal(first.revision, initial.revision)
  assert.equal(writes, 1)
  assert.deepEqual(first.archive(), initial)
  code(await first.advanceToTick(1000000), 'gate.busy')
  assert.equal(first.revision, 2)
  assert.equal(first.tick, 1000000)
  assert.equal(first.snapshot().cursor, 0)
  await first.close()
  const second = value(await rooms.resume('checkpoint'))
  code(await second.advanceTo(1), 'gate.closed')
  assert.equal(second.revision, 4)
  assert.equal(second.snapshot().cursor, 1)
  code(await second.send('use'), 'gate.stuck')
  assert.equal(second.revision, 5)
  assert.equal(second.read(n), 1)
  assert.deepEqual(
    second.outbox().map((x) => x.output.name),
    ['moved'],
  )
  await second.close()
  const final = value(await rooms.resume('checkpoint'))
  assert.equal(value(await final.advanceToTick(1000001)), 1000001)
  assert.equal(final.read(n), 1)
  assert.deepEqual(
    final.outbox().map((x) => x.output.name),
    ['moved'],
  )
  await final.close()
})
