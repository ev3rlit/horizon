import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify, parse } from 'yaml'
import { z } from 'zod'
import {
  add,
  algebra,
  at,
  atomic,
  batch,
  compileGame,
  component,
  compose,
  cue,
  cues,
  derive,
  deliveryReportSchema,
  despawn,
  divide,
  emit,
  entity,
  event,
  eventBatchSchema,
  field,
  game,
  increment,
  integerInput,
  message,
  multiply,
  numberInput,
  payload,
  primitive,
  ref,
  reject,
  seconds,
  sequence,
  set,
  spawn,
  wait,
  when,
  type EventBuffer,
  type GameInput,
  type Result,
  type SimulationOptions,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const parcels = field('parcels', integerInput(1, 32))
const cost = field('cost', numberInput(0, 1000))
const arrive = event('arrive', parcels, cost)
const crate = { parcels: 3, cost: 2.5 }
function depot(id: string) {
  const collect = sequence(
    increment('balance', -1),
    emit('paid', ref('balance')),
    set('share', divide(12, payload())),
  )
  return entity(
    id,
    component('balance', 100),
    component('share', 0),
    component('stock', 0),
    derive('total', add(ref('stock'), ref('balance'))),
    when(
      arrive,
      sequence(
        increment('stock', payload(parcels)),
        increment('balance', multiply(-1, multiply(payload(parcels), payload(cost)))),
        emit('invoice', ref('balance')),
      ),
    ),
    when(event('credit'), increment('balance', payload())),
    when(event('collect'), collect),
    when(event('reserve'), atomic(collect)),
    when(event('late', cost, parcels), sequence(wait(seconds(1)), emit('lateDelivery', payload(cost)))),
    when(event('deny'), reject('permit.denied')),
    when(at(seconds(2)), emit('clock')),
  )
}
const plan = compileGame(game(depot('Depot')))
const cash = ref('Depot', 'balance'),
  stock = ref('Depot', 'stock')
const shipment = message('arrive', crate)
const restock = batch(message('credit', 5), shipment)
const commands = batch(
  restock,
  message('collect', 0),
  message('deny'),
  message('reserve', 0),
  message('collect', 2),
)
function observed() {
  const log: unknown[] = []
  const options: SimulationOptions = {
    onEmit: (out) => log.push(['out', out]),
    onChange: (e) => log.push(['change', e]),
    onDecision: (e) => log.push(['decision', e]),
    onError: (e, h) => log.push(['error', e, h]),
  }
  const run = plan.create(options)
  run.subscribe(cash, (amount, previous) => log.push(['subscription', amount, previous]))
  return { run, log }
}

test('Nested batches compose in declaration order. Timed cues retain insertion order, the normal replay clock and JSON/YAML fields', () => {
  const nested = batch(batch(), compose(restock, batch(message('credit', -1))))
  const expected = batch(message('credit', 5), shipment, message('credit', -1))
  assert.deepEqual(nested, expected)
  assert.ok(Object.isFrozen(nested.items[1].value))
  const atTwo = cues(seconds(2), nested)
  assert.deepEqual(atTwo, [
    cue(seconds(2), 'credit', 5),
    cue(seconds(2), 'arrive', crate),
    cue(seconds(2), 'credit', -1),
  ])
  for (const decoded of [JSON.parse(JSON.stringify(nested)), parse(stringify(nested))]) {
    assert.deepEqual(eventBatchSchema.parse(decoded), expected)
    const tape = value(plan.replay({ through: 2, inputs: cues(seconds(2), decoded) }))
    const last = [...tape].at(-1)!
    assert.deepEqual(
      last.outputs.map((e) => e.name),
      ['clock', 'invoice'],
    )
    assert.equal(last.state.values['Depot.balance'], 96.5)
  }
})

test('One direct call per delivery, including previous stages, atomic rollback, observers and a same-tick retry after refusal', () => {
  const direct = observed(),
    buffered = observed()
  const queue = value(buffered.run.eventBuffer(8))
  assert.equal(value(queue.append(commands)), 6)
  assert.equal(value(queue.append(batch())), 6)
  assert.deepEqual(value(queue.pending()), commands)
  assert.equal(buffered.log.length, 0)
  const first = value(queue.drain())
  assert.equal(first.remaining, 3)
  assert.deepEqual(
    first.items.map((r) => r.event),
    ['credit', 'arrive', 'collect'],
  )
  const partial = first.items[2]
  assert.equal(partial.error?.code, 'math.divideByZero')
  assert.equal(partial.error?.context.committed, true)
  assert.deepEqual(
    partial.outputs.map((o) => o.value),
    [96.5],
  )
  assert.deepEqual(value(queue.pending()), batch(commands.items.slice(3)))
  const rest = value(queue.drain({ onError: 'continue' }))
  assert.equal(rest.remaining, 0)
  assert.equal(rest.items[0].error?.code, 'permit.denied')
  assert.equal(rest.items[1].error?.context.committed, false)
  assert.deepEqual(rest.items[1].outputs, [])
  assert.equal(rest.items[2].outputs[0].value, 95.5)
  const reports = first.items.concat(rest.items)
  for (const [i, cmd] of commands.items.entries()) {
    const result = direct.run.trySend(cmd.event, cmd.value, cmd.entity)
    if (!result.ok) assert.deepEqual(reports[i].error, result.error)
    else assert.deepEqual(reports[i].outputs, result.value)
  }
  assert.equal(queue.size, 0)
  assert.deepEqual(value(queue.drain()), { items: [], remaining: 0 })
  assert.ok(Object.isFrozen(partial.outputs))
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first)
  assert.deepEqual(deliveryReportSchema.parse(first), first)
  assert.deepEqual(buffered.run.snapshot(), direct.run.snapshot())
  assert.deepEqual(buffered.log, direct.log)
  assert.equal(buffered.run.read(cash), 95.5)
})

test('Invalid, oversized or inaccessible batches append nothing. Capacity, fields, event and target report their own paths', () => {
  const run = plan.create()
  for (const n of [0, 2.5, -2, 4097, NaN]) problem(run.eventBuffer(n), 'buffer.capacity')
  const q = value(run.eventBuffer(3))
  value(q.push('credit', 3))
  const before = value(q.pending())
  problem(q.append(commands), 'buffer.full')
  const bad = batch(shipment, message('arrive', { ...crate, cost: -1 }))
  assert.deepEqual(problem(q.append(bad), 'input.field').path, ['items', 1, 'value', 'cost'])
  assert.deepEqual(problem(q.append(batch(shipment, message('lost'))), 'input.event').path, ['items', 1])
  assert.deepEqual(problem(q.append(batch(message('arrive', crate, 'Missing'))), 'input.event').path, [
    'items',
    0,
  ])
  let reads = 0
  const unsafe = {
    get items() {
      reads++
      return []
    },
  }
  problem(q.append(unsafe), 'declaration.value')
  const valueRecord = {
    parcels: 1,
    get cost() {
      reads++
      return 99
    },
  }
  problem(q.push('arrive', valueRecord), 'declaration.value')
  assert.equal(reads, 0)
  assert.deepEqual(value(q.pending()), before)
  value(q.append(restock))
  assert.equal(q.size, 3)
  problem(q.push('credit', 1), 'buffer.full')
  assert.equal(value(q.clear()), 3)
  assert.equal(run.read(cash), 100)
  value(q.push('credit', 2))
  value(q.drain())
  assert.equal(run.read(cash), 102)
})

test('Cancellation and reentrancy preserve the unconsumed suffix and cannot duplicate a committed output', () => {
  const seen: string[] = []
  const abort = new AbortController()
  let q: EventBuffer
  const run = plan.create({
    onEmit: (out) => {
      seen.push(out.name)
      for (const r of [
        q.push('credit', 999),
        q.append(restock),
        q.drain(),
        q.clear(),
        run.trySend('credit', 999),
        run.eventBuffer(),
      ])
        problem(r, 'runtime.busy')
      abort.abort()
    },
  })
  q = value(run.eventBuffer())
  value(q.append(batch(shipment, message('credit', 1), shipment)))
  const result = value(q.drain({ signal: abort.signal }))
  assert.equal(result.items.length, 1)
  assert.equal(result.remaining, 2)
  assert.equal(result.cancelled?.kind, 'cancelled')
  assert.equal(result.cancelled?.context.consumed, 1)
  problem(q.drain({ signal: abort.signal }), 'buffer.cancelled')
  assert.equal(q.size, 2)
  value(q.drain())
  assert.deepEqual(seen, ['invoice', 'invoice'])
  assert.equal(run.read(cash), 86)
})

test('Receiver failures keep the output and never enqueue it again', () => {
  const run = plan.create({
    onEmit() {
      throw new Error('speaker unplugged')
    },
  })
  const queue = value(run.eventBuffer())
  value(queue.append(batch(message('collect', 0), shipment, message('credit', 2))))
  const first = value(queue.drain())
  assert.equal(first.items[0].error?.code, 'delivery.failed')
  assert.equal(first.items[0].error?.cause?.cause?.code, 'math.divideByZero')
  assert.deepEqual(
    first.items[0].outputs.map((out) => out.name),
    ['paid'],
  )
  const end = value(queue.drain({ onError: 'continue' }))
  assert.equal(end.items[0].error?.code, 'delivery.failed')
  assert.deepEqual(
    end.items[0].outputs.map((out) => out.name),
    ['invoice'],
  )
  assert.equal(run.read(cash), 93.5)
  assert.equal(queue.size, 0)
})

test('A reused page cannot alter a delayed action. Rollback and disposal detach old queues and release the owner', () => {
  const receipts: number[] = []
  const run = plan.create({ onEmit: (e) => receipts.push(e.value) })
  const queue = value(run.eventBuffer(4))
  const order = { ...crate }
  value(queue.push('late', order))
  order.cost = 0
  const record = value(queue.pending())
  assert.deepEqual(record.items[0].value, crate)
  value(queue.drain())
  const saved = run.snapshot()
  value(queue.push('late', order))
  value(queue.drain())
  run.advanceTo(1)
  assert.deepEqual(receipts, [2.5, 0])
  value(queue.push('credit', 9))
  value(run.rollback(saved))
  problem(queue.drain(), 'buffer.detached')
  problem(queue.push('credit', 8), 'buffer.detached')
  assert.equal(value(queue.clear()), 1)
  const next = value(run.eventBuffer())
  value(next.push('credit', 8))
  value(next.drain())
  assert.equal(run.read(cash), 108)
  run.dispose()
  problem(next.drain(), 'buffer.detached')
  problem(run.eventBuffer(), 'runtime.disposed')
})

test('Typed delivery binds a target generation but resolves a broadcast against current recipients', () => {
  const run = plan.create()
  const q = value(run.eventBuffer())
  const original = run.handle('Depot')
  value(q.push('arrive', crate, original))
  value(q.push('credit', 1, 'Depot'))
  value(q.push('arrive', crate))
  value(run.edit(despawn('Depot'), spawn(depot('Depot')), spawn(depot('East'))))
  problem(q.push('arrive', crate, original), 'ecs.stale')
  problem(q.pending(), 'ecs.stale')
  const result = value(q.drain({ onError: 'continue' }))
  assert.deepEqual(
    result.items.map((o) => o.error?.code),
    ['ecs.stale', 'ecs.stale', undefined],
  )
  assert.equal(run.read(cash), 92.5)
  assert.equal(run.read(stock), 3)
  assert.equal(run.read(ref('East', 'stock')), 3)
  value(q.push('credit', 2))
  value(
    run.edit(
      despawn('Depot'),
      despawn('East'),
      spawn(entity('New', when(event('credit', cost), emit('got', payload(cost))))),
    ),
  )
  const [entry] = value(q.drain()).items
  assert.equal(entry.error?.code, 'input.value')
  assert.equal(entry.error?.context.committed, false)
})

test('Type columns span multiple pages and wrap after an interrupted prefix without changing a single delivery', () => {
  const a = observed(),
    b = observed()
  const q = value(a.run.eventBuffer(1024))
  const work: GameInput[] = []
  function addRow(i: number) {
    const item =
      i === 150
        ? cue(seconds(0), 'deny')
        : i % 3
          ? cue(seconds(0), 'arrive', { parcels: (i % 32) + 1, cost: (i % 14) / 2 })
          : cue(seconds(0), 'credit', i + 0.25)
    value(q.push(item.event, item.value))
    work.push(item)
  }
  for (let i = 0; i < 1024; i++) addRow(i)
  const first = value(q.drain())
  assert.equal(first.items.length, 151)
  for (let i = 1024; i < 1175; i++) addRow(i)
  assert.equal(q.size, 1024)
  assert.deepEqual(cues(seconds(0), value(q.pending())), work.slice(151))
  const next = value(q.drain())
  assert.equal(next.items.length, 1024)
  for (const input of work) b.run.trySend(input.event, input.value)
  assert.deepEqual(a.run.snapshot(), b.run.snapshot())
  assert.deepEqual(a.log, b.log)
  const allocated = q.stats()
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 1024; i++) addRow(2000 + i)
    value(q.drain())
  }
  assert.deepEqual(q.stats(), allocated)
  assert.equal(allocated.activePages, 0)
  assert.ok(allocated.reservedBytes >= 1024 * 8)
  assert.ok(allocated.reservedBytes < 1024 * 32)
})

test('Only detached batches reuse links, and those links expire even on a same-name respawn', () => {
  const run = plan.create()
  const queue = value(run.eventBuffer())
  const origin = { ...crate }
  const order = batch(message('arrive', origin, 'Depot'))
  origin.parcels = 31
  const mutable = structuredClone(order)
  for (const x of [order, mutable, order]) value(queue.append(x))
  mutable.items[0].value = { parcels: -1, cost: 0 }
  problem(queue.append(mutable), 'input.field')
  assert.equal(value(queue.drain()).items.length, 3)
  assert.equal(run.read(stock), 9)
  value(run.edit(despawn('Depot'), spawn(depot('Depot'))))
  value(queue.append(order))
  assert.equal(value(queue.drain()).items[0].error, undefined)
  assert.equal(run.read(stock), 3)
  value(run.edit(despawn('Depot'), spawn(entity('Depot', when(event('arrive'), emit('incompatible'))))))
  problem(queue.append(order), 'input.value')
  assert.equal(queue.size, 0)
})

test('Stop on a broken primitive even when a failed diagnostic receiver wraps the invariant', () => {
  const bad = primitive({
    id: 'sensor.bad',
    version: 1,
    parameters: [],
    options: z.null(),
    bind: () => () => {
      throw Error('unavailable')
    },
  })
  const wiring = compileGame(
    game(
      entity(
        'Port',
        when(event('start'), emit('starting')),
        when(event('sample'), emit('sample', bad(null))),
        when(event('end'), emit('stopping')),
      ),
    ),
    { algebra: algebra(bad) },
  )
  for (const observer of [
    undefined,
    () => {
      throw Error('offline')
    },
  ]) {
    const run = wiring.create({ onError: observer })
    const q = value(run.eventBuffer())
    value(q.append(batch(message('start'), message('sample'), message('end'))))
    const result = value(q.drain({ onError: 'continue' }))
    assert.equal(result.items[1].error?.code, observer ? 'delivery.failed' : 'operation.contract')
    assert.equal(result.items.length, 2)
    assert.equal(result.remaining, 1)
    problem(q.drain(), 'operation.contract')
    assert.equal(value(q.clear()), 1)
  }
})

test('Thirty-two contiguous columns preserve safe integer limits, field order by name and interleaved recipient order', () => {
  const fields = Array.from({ length: 32 }, (_, i) =>
    field('f' + i, integerInput(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)),
  )
  const gamePlan = compileGame(
    game(
      ['A', 'B'].map((id, index) =>
        entity(
          id,
          when(
            event('report', index === 1 ? fields.toReversed() : fields),
            fields.map((f) => emit(f.id, payload(f))),
          ),
        ),
      ),
    ),
  )
  const run = gamePlan.create()
  const queue = value(run.eventBuffer(257))
  const expected: number[][] = []
  for (let i = 0; i < 257; i++) {
    const cells = fields.map((_, j) =>
      j === 0 ? Number.MIN_SAFE_INTEGER : j === 31 ? Number.MAX_SAFE_INTEGER : i * 100 + j,
    )
    expected.push(cells)
    const row = Object.fromEntries(cells.map((v, j) => ['f' + j, v]).reverse())
    value(queue.push('report', row, i % 2 ? 'B' : 'A'))
  }
  const report = value(queue.drain())
  assert.deepEqual(
    report.items.map((r) => r.outputs.map((o) => o.value)),
    expected,
  )
  assert.ok(report.items.every((r, i) => r.entity === (i % 2 ? 'B' : 'A')))
  assert.equal(queue.stats().reservedBytes, Math.ceil(257 / 4) * 1024)
})

test('A per-frame delivery budget splits a queue at message boundaries without advancing the clock', () => {
  const run = plan.create()
  const q = value(run.eventBuffer(4))
  value(q.append(batch(shipment, restock)))
  for (const maxItems of [0, -1, NaN, 1.5, 4097]) {
    problem(q.drain({ maxItems }), 'buffer.limit')
    assert.equal(q.size, 3)
  }
  run.advanceTo(0.5)
  const first = value(q.drain({ maxItems: 1 }))
  assert.equal(first.remaining, 2)
  assert.equal(first.items[0].outputs[0].time, 0.5)
  run.advanceTo(1)
  const rest = value(q.drain({ maxItems: 10 }))
  assert.equal(rest.remaining, 0)
  assert.equal(rest.items[1].outputs[0].time, 1)
  assert.equal(run.time, 1)
  assert.equal(run.read(cash), 90)
})
