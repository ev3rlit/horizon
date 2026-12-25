import assert from 'node:assert/strict'
import test from 'node:test'
import { compileNetwork, network, replica, replicate, serverOnly } from '../packages/engine/src/network'
import {
  atomic,
  boost,
  compileGame,
  component,
  cue,
  emit,
  entity,
  err,
  event,
  game,
  increment,
  issue,
  ok,
  publicationSchema,
  publisher,
  ref,
  reject,
  restoreGame,
  seconds,
  sequence,
  when,
  type Publication,
  type Result,
} from '../packages/engine/src/composition'

function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const level = ref('Kiln', 'level')
const warm = sequence(increment('level', 1), boost('heat', 10, seconds(1)), emit('warm', level))
const spec = game(
  entity(
    'Kiln',
    component('level', 0),
    component('heat', 0),
    when(event('fire'), warm),
    when(
      event('abort'),
      atomic(sequence(increment('level', 1), emit('warm', level), reject('supply.empty'))),
    ),
    when(event('stop'), sequence(warm, reject('supply.empty'))),
  ),
)
const plan = compileGame(spec)
const once = { kind: 'once' } as const
const retry = { kind: 'idempotent', capacity: 3 } as const
const offline = () => err(issue('meter.offline', { phase: 'effect' }))

test('Lost acknowledgements retry only the committed publication addressed to one idempotent receiver', () => {
  const ledger = new Set<string>()
  const calls: string[] = []
  const seen: Publication[] = []
  let count = 0
  let attempt = 0
  const meter = publisher({ stream: 'Meter', policy: retry }, (entry) => {
    if (entry.kind !== 'output') return ok(null)
    assert.ok(Object.isFrozen(entry.data))
    calls.push(entry.key)
    if (!ledger.has(entry.key)) {
      count += entry.data.value
      ledger.add(entry.key)
    }
    if (++attempt === 1) return offline()
    failure(meter.retry(entry.key), 'delivery.busy')
    return ok(null)
  })
  const audit = publisher({ stream: 'Audit', policy: once }, (entry) => {
    seen.push(entry)
    return ok(null)
  })
  const delivered: string[] = []
  const sim = plan.create({ publishers: [meter, audit], onEmit: (e) => delivered.push(e.name) })
  const error = failure(sim.trySend('fire'), 'delivery.failed')
  assert.equal(error.context.committed, true)
  assert.equal(error.context.retryable, 1)
  assert.equal(error.cause?.context.key, 'Meter.1.1')
  assert.equal(error.cause?.cause?.code, 'meter.offline')
  assert.equal(sim.read(level), 1)
  assert.deepEqual(delivered, ['warm'])
  assert.deepEqual(
    seen.map((e) => e.key),
    ['Audit.1.0', 'Audit.1.1'],
  )
  for (const e of seen) assert.deepEqual(publicationSchema.parse(JSON.parse(JSON.stringify(e))), e)
  const [item] = meter.pending()
  assert.equal(item.index, 1)
  assert.equal(item.revision, 1)
  const saved = sim.snapshot()
  const reloaded = restoreGame(JSON.parse(JSON.stringify(saved)), { publishers: [meter, audit] })
  assert.equal(calls.length, 1)
  assert.deepEqual(meter.retry(item.key), ok(item))
  assert.deepEqual(meter.pending(), [])
  assert.equal(count, 1)
  assert.deepEqual(calls, [item.key, item.key])
  failure(meter.retry(item.key), 'delivery.missing')
  assert.deepEqual(sim.snapshot(), saved)
  assert.deepEqual(reloaded.snapshot(), saved)
  reloaded.advanceTo(1)
  assert.deepEqual(
    seen.map((e) => [e.kind, e.tick]),
    [
      ['effect', 0],
      ['output', 0],
      ['effect', 1000000],
    ],
  )
  assert.equal(seen[2].key, 'Audit.2.0')
  assert.equal(sim.read(level), 1)
  sim.dispose()
  reloaded.dispose()
})
test('A failed atomic bundle produces no publications. Previously committed stages remain visible', () => {
  const rows: Publication[] = []
  const port = publisher({ stream: 'Log', policy: once }, (entry) => {
    rows.push(entry)
    return ok(null)
  })
  const sim = plan.create({ publishers: [port] })
  failure(sim.trySend('abort'), 'supply.empty')
  assert.equal(sim.read(level), 0)
  assert.equal(rows.length, 0)
  failure(sim.trySend('stop'), 'supply.empty')
  assert.equal(sim.read(level), 1)
  assert.deepEqual(
    rows.map((row) => row.key),
    ['Log.1.0', 'Log.1.1'],
  )
  const tape = plan.replay({ inputs: [cue(seconds(0), 'fire')], through: 1, step: 1 })
  assert.ok(tape.ok)
  const frames = [...tape.value]
  assert.deepEqual(
    frames.flatMap((f) => f.outputs).map((o) => o.name),
    ['warm'],
  )
  assert.deepEqual(
    frames.flatMap((f) => f.effects).map((e) => e.kind),
    ['apply', 'expire'],
  )
  assert.equal(rows.length, 2)
})
test('Capacity, acknowledgement, binding and retry policy are explicit. No failure displaces a pending key', () => {
  const meter = publisher({ stream: 'Meter', policy: { kind: 'idempotent', capacity: 1 } }, offline)
  const noRetry = publisher({ stream: 'Audio', policy: once }, () => {
    throw new Error('detached')
  })
  failure(plan.tryCreate({ publishers: [meter, meter] }), 'delivery.binding')
  const sim = plan.create({ publishers: [meter, noRetry] })
  const first = failure(sim.trySend('fire'), 'delivery.failed')
  assert.equal(first.context.count, 4)
  assert.equal(first.context.retryable, 1)
  assert.deepEqual(noRetry.pending(), [])
  const [saved] = meter.pending()
  failure(meter.retry(saved.key), 'delivery.receiver')
  const next = failure(sim.trySend('fire'), 'delivery.failed')
  assert.equal(next.context.retryable, 0)
  assert.equal(next.cause?.context.full, true)
  assert.deepEqual(meter.pending(), [saved])
  assert.deepEqual(meter.discard(saved.key), ok(saved))
  assert.deepEqual(meter.pending(), [])
  failure(meter.retry(saved.key), 'delivery.missing')
  const invalid = publisher({ stream: 'Invalid', policy: once }, () => undefined as never)
  const ack = failure(plan.create({ publishers: [invalid] }).trySend('fire'), 'delivery.failed')
  assert.equal(ack.cause?.cause?.code, 'delivery.ack')
})

test('A nested publish from another simulation retains its key and never calls a busy receiver twice', () => {
  const calls: string[] = []
  const sink = publisher({ stream: 'Shared', policy: retry }, (entry) => {
    calls.push(entry.key)
    if (calls.length === 1) {
      const error = failure(secondary.trySend('fire'), 'delivery.failed')
      assert.equal(error.context.retryable, 2)
      assert.equal(error.cause?.cause?.code, 'delivery.busy')
      failure(sink.retry('Shared.2.0'), 'delivery.busy')
    }
    return ok(null)
  })
  const primary = plan.create({ publishers: [sink] })
  const secondary = plan.create({ publishers: [sink] })
  primary.send('fire')
  assert.deepEqual(calls, ['Shared.1.0', 'Shared.1.1'])
  assert.deepEqual(
    sink.pending().map((e) => e.key),
    ['Shared.2.0', 'Shared.2.1'],
  )
  for (const e of sink.pending()) assert.deepEqual(sink.retry(e.key), ok(e))
  assert.deepEqual(calls, ['Shared.1.0', 'Shared.1.1', 'Shared.2.0', 'Shared.2.1'])
  assert.equal(secondary.read(level), 1)
  primary.dispose()
  secondary.dispose()
})

function success<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
test('A rejected atomic candidate never crosses the snapshot, recording or replication boundary', () => {
  const heat = ref('Kiln', 'heat')
  const linked = compileNetwork(network(spec, replicate(level, serverOnly())))
  const ledger: Publication[] = []
  const log = publisher({ stream: 'Log', policy: once }, (item) => {
    ledger.push(item)
    return ok(null)
  })
  const live = linked.server('KilnRoom', { publishers: [log] })
  const guest = replica('Guest')
  const initial = success(live.join(guest.id))
  success(guest.accept(initial))
  assert.deepEqual(
    initial.fields.map((f) => f.field),
    ['Kiln.level'],
  )
  failure(live.send('abort'), 'supply.empty')
  const rejected = success(live.frame(guest.id, guest.cursor))
  assert.deepEqual(rejected.fields, [])
  success(guest.accept(rejected))
  assert.equal(guest.read(level), 0)
  assert.equal(ledger.length, 0)
  const savedBefore = restoreGame(live.snapshot())
  assert.deepEqual(savedBefore.inspect().values, { 'Kiln.level': 0, 'Kiln.heat': 0 })
  savedBefore.dispose()

  success(live.send('fire'))
  const replay = success(
    linked.game.replay({ inputs: [cue(seconds(0), 'fire')], through: 1, step: 0.5 }),
  )
  const frames = [...replay]
  assert.deepEqual(
    frames.map((f) => f.tick),
    [0, 500000, 1000000],
  )
  assert.equal(ledger.length, 2)
  for (const frame of frames) {
    success(live.advanceToTick(frame.tick))
    const packet = success(live.frame(guest.id, guest.cursor))
    assert.ok(packet.fields.every((row) => row.field === 'Kiln.level'))
    success(guest.accept(packet))
    assert.equal(guest.read(level), frame.state.values['Kiln.level'])
    assert.equal(guest.read(heat), undefined)
    const saved = JSON.parse(JSON.stringify(live.snapshot()))
    const copy = restoreGame(saved, { publishers: [log] })
    assert.deepEqual(copy.inspect(), frame.state)
    assert.equal(copy.read(heat), live.read(heat))
    copy.dispose()
    if (frame.tick === 500000) {
      const resumed = success(linked.resume('Reopened', saved))
      const late = success(resumed.join('Visitor'))
      assert.deepEqual(
        late.fields.map((f) => [f.field, f.value]),
        [['Kiln.level', 1]],
      )
      assert.equal(ledger.length, 2)
      success(resumed.advanceTo(1))
      assert.equal(resumed.read(heat), 0)
      resumed.dispose()
    }
  }
  assert.deepEqual(
    ledger.map((e) => e.data),
    frames.flatMap((f) => [...f.effects, ...f.outputs]),
  )
  assert.deepEqual(
    ledger.map((e) => e.key),
    ['Log.1.0', 'Log.1.1', 'Log.2.0'],
  )
  live.dispose()
})
