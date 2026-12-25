import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stringify, parse } from 'yaml'
import { z } from 'zod'
import { clock, instant } from '../packages/engine/src/chrono'
import { compileScenarioResult, cueAt, cuesFrom, scenario } from '../packages/engine/src/scenario'
import { openCatalogs, rows } from '../packages/engine/src/game-data'
import { domain, command, compileDomainResult } from '../packages/engine/src/domains'
import {
  compileNetwork,
  compileNetworkResult,
  network,
  replicate,
  clientInput,
  serverOnly,
} from '../packages/engine/src/network'
import { memoryStore } from '../packages/engine/src/persistence'
import { compileStreaming, chunk, grid, streaming, meters } from '../packages/engine/src/streaming'
import {
  add,
  at,
  atomic,
  above,
  component,
  compileGame,
  compileGameResult,
  cue,
  derive,
  defineFeature,
  despawn,
  dynamic,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  library,
  matching,
  multiply,
  numberInput,
  onError,
  parallel,
  payload,
  recover,
  ref,
  reject,
  seconds,
  spawn,
  simulationSchema,
  sequence,
  set,
  system,
  timeline,
  wait,
  when,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem<T>(r: Result<T>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const quantity = field('quantity', integerInput(1, 80))
const price = field('price', numberInput(0, 100))
const order = event('receive', '입고', quantity, price)
const cargo = { quantity: 3, price: 2.5 }
const store = game(
  entity(
    'Shop',
    component('stock', 0),
    component('paid', 0),
    when(
      order,
      atomic(
        sequence(
          increment('stock', payload('quantity')),
          increment('paid', multiply(payload('quantity'), payload('price'))),
          emit('receipt', ref('paid')),
        ),
      ),
    ),
    when(event('refund'), increment('paid', multiply(-1, payload()))),
  ),
)
const stock = ref('Shop', 'stock'),
  paid = ref('Shop', 'paid')
test('A single bounded payload feeds a transaction, live commands, prepared recordings and JSON/YAML replays', () => {
  const inputs = [cue(seconds(1), 'receive', cargo), cue(seconds(1), 'refund', 2)]
  for (const source of [store, JSON.parse(JSON.stringify(store)), parse(stringify(store))]) {
    const plan = compileGame(source)
    const run = plan.create()
    assert.deepEqual(
      value(run.trySend('receive', cargo)).map((x) => x.value),
      [7.5],
    )
    run.send('refund', 2)
    assert.equal(run.read(stock), 3)
    assert.equal(run.read(paid), 5.5)
    const replayed = plan.prepare({ inputs })
    replayed.advanceTo(1)
    run.advanceTo(1)
    assert.deepEqual(replayed.inspect(), run.inspect())
    const spec = { inputs, through: 1 }
    const tape = value(plan.replay(spec))
    assert.deepEqual([...tape].at(-1)?.state.values, { 'Shop.stock': 3, 'Shop.paid': 5.5 })
    const prepared = value(plan.withInputs({ inputs }))
    assert.deepEqual([...value(prepared.replay({ through: 1 }))], [...tape])
  }
})
test('Reject malformed payloads before any rule or getter runs, with source paths for every field', () => {
  const plan = compileGame(store)
  const out: string[] = []
  const run = plan.prepare({ onEmit: (x) => out.push(x.name) })
  const before = run.snapshot()
  for (const [record, key] of [
    [{ price: 2 }, 'quantity'],
    [{ ...cargo, price: -1 }, 'price'],
    [{ ...cargo, quantity: 1.3 }, 'quantity'],
    [{ ...cargo, tax: 1 }, 'tax'],
  ] as const) {
    const err = problem(run.trySend('receive', record), 'input.field')
    assert.equal(err.kind, 'rejection')
    assert.deepEqual(err.path, ['value', key])
    assert.equal(err.context.committed, false)
    const invalid = problem(
      plan.replay({ through: 1, inputs: [cue(seconds(1), 'receive', record)] }),
      'input.field',
    )
    assert.deepEqual(invalid.path, ['inputs', 0, 'value', key])
    assert.equal(invalid.phase, 'compile')
  }
  problem(run.trySend('refund', cargo), 'input.value')
  problem(run.trySend('receive'), 'input.value')
  let accessed = 0
  const unsafe = {
    quantity: 1,
    get price() {
      accessed++
      return 1
    },
  }
  const bad = run.trySend('receive', unsafe)
  assert.equal(bad.ok, false)
  assert.equal(accessed, 0)
  assert.deepEqual(run.snapshot(), before)
  assert.deepEqual(out, [])
})
test('Shape mismatches are static errors. Broadcast routes may declare fields in different orders', () => {
  const rule = (id: string, trigger: ReturnType<typeof event>) =>
    entity(id, component('n', 0), when(trigger, increment('n', 1)))
  for (const [input, code, part] of [
    [game(rule('A', order), rule('B', event('receive'))), 'input.contract', 'trigger'],
    [
      game(rule('A', order), rule('B', event('receive', field('quantity', numberInput(1, 80)), price))),
      'input.contract',
      'trigger',
    ],
    [game(rule('A', event('broken', price, price))), 'input.duplicateField', 'fields'],
    [game(rule('A', event('broken', field('invalid', integerInput(9, 4))))), 'input.range', 'fields'],
    [game(entity('A', when(order, emit('oops', payload('missing'))))), 'input.unknownField', 'value'],
    [game(entity('A', when(order, emit('oops', payload())))), 'input.unknownField', 'value'],
    [
      game(entity('A', when(event('one'), emit('oops', payload('quantity'))))),
      'input.unknownField',
      'value',
    ],
    [game(entity('A', derive('oops', payload('quantity')))), 'composition.invalid', 'components'],
  ] as const) {
    const err = problem(compileGameResult(input), code)
    assert.ok(err.path.includes(part), JSON.stringify(err))
  }
  const routes = game(
    rule('A', order),
    rule('B', event('receive', price, quantity)),
    system('Copy', matching('n'), when(order, increment('n', payload('quantity')))),
  )
  const run = compileGame(routes).create()
  run.send('receive', cargo)
  run.send('receive', { price: 10, quantity: 7 }, 'A')
  assert.deepEqual(run.inspect().values, { 'A.n': 12, 'B.n': 4 })
})
test('Deferrals, compensation and parallel joins retain the originating message across save, restore and an intervening scalar input', () => {
  const shipment = game(
    entity(
      'Store',
      component('count', 0),
      when(
        order,
        sequence(
          parallel(
            sequence(wait(seconds(1)), increment('count', payload('quantity'))),
            recover(
              sequence(wait(seconds(2)), reject('ferry.late')),
              onError('ferry.late', increment('count', payload('price'))),
            ),
          ),
          emit('ready', add(ref('count'), payload('quantity'))),
        ),
      ),
      when(event('shift'), set('count', payload())),
    ),
  )
  const plan = compileGame(shipment)
  const source = { ...cargo },
    out: number[] = []
  const run = plan.create({ onEmit: (x) => out.push(x.value) })
  run.send('receive', source)
  source.quantity = 44
  run.send('shift', 1)
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  assert.ok(
    saved.flow.nodes.some((x: { payload?: unknown }) => x.payload && typeof x.payload === 'object'),
  )
  const restoredOut: number[] = []
  const resumed = plan.restore(saved, { onEmit: (x) => restoredOut.push(x.value) })
  run.advanceTo(2)
  resumed.advanceTo(2)
  assert.deepEqual(run.snapshot(), resumed.snapshot())
  assert.deepEqual(out, [9.5])
  assert.deepEqual(restoredOut, out)
  for (const bad of [99, { price: 4 }, { ...cargo, quantity: 0 }, { ...cargo, price: 3 }]) {
    const corrupt = structuredClone(saved)
    corrupt.flow.nodes.find((x: { payload?: unknown }) => typeof x.payload === 'object').payload = bad
    problem(plan.tryRestore(corrupt), 'runtime.continuation')
  }
})
test('Timer and reactive continuations never inherit an input record, even when started from its reactive write', () => {
  const plan = compileGame(
    game(
      entity(
        'Port',
        component('n', 0),
        when(order, increment('n', payload('quantity'))),
        when(above(ref('n'), 1), sequence(wait(seconds(1)), emit('up'))),
        when(at(seconds(0.5)), sequence(wait(seconds(2)), emit('later'))),
      ),
    ),
  )
  const run = plan.create()
  run.send('receive', cargo)
  run.advanceTo(0.5)
  const snap = run.snapshot()
  for (const node of snap.flow.nodes) if ('payload' in node) assert.equal(typeof node.payload, 'number')
  const restored = plan.restore(snap)
  restored.advanceTo(3)
  assert.equal(restored.inspect().waiting, 0)
})

test('Timeline checks malformed records before seeking and isolates authored, live and exported inputs', () => {
  const authored = { ...cargo }
  const score = { game: store, inputs: [cue(seconds(1), 'receive', authored)], bindings: [] }
  const invalid = simulationSchema.safeParse({
    ...score,
    inputs: [cue(seconds(1), 'receive', { ...cargo, price: 101 })],
  })
  assert.ok(!invalid.success)
  assert.deepEqual(invalid.error.issues[0].path, ['inputs', 0, 'value', 'price'])
  const player = timeline(score, 100)
  try {
    const live = { ...cargo }
    authored.quantity = 17
    value(player.trySend(2, 'receive', live))
    live.price = 100
    const exported = player.recording()
    for (const input of exported) {
      assert.ok(typeof input.value === 'object')
      input.value.price = 99
    }
    problem(player.trySend(1, 'receive', { price: 2 }), 'input.field')
    assert.deepEqual(player.recording(), [
      cue(seconds(1), 'receive', cargo),
      cue(seconds(2), 'receive', cargo),
    ])
    assert.equal(player.read(0, paid), 0)
    assert.equal(player.read(2, paid), 15)
  } finally {
    player.dispose()
  }
})

test('Catalog-expanded cues retain the query row and field when the calendar would reorder them', () => {
  const features = library({ shop: defineFeature(z.strictObject({}), () => store) })
  const story = scenario(
    { clock: clock(instant('2026-12-20T02:00:00Z')), schemaVersion: 1 },
    features.use('shop', {}),
    cueAt('2s', 'receive', cargo),
    cuesFrom(rows('Deliveries')),
  )
  const fromCatalog = (quantity: number) =>
    compileScenarioResult(story, {
      features,
      data: openCatalogs({
        format: 'everlight.game-data/1',
        schemaVersion: 1,
        rows: [
          { id: 'a', at: '4s', event: 'refund', value: 2 },
          { id: 'b', at: '1s', event: 'receive', value: { quantity, price: 4 } },
        ],
        collections: { Deliveries: { rows: [0, 1], key: ['id'], indexes: [] } },
        links: [],
      }),
    })
  assert.deepEqual(problem(fromCatalog(85), 'input.field').path, [
    'inputs',
    1,
    'from',
    1,
    'value',
    'quantity',
  ])
  const program = value(fromCatalog(2))
  const run = program.create()
  run.advanceTo(4)
  assert.equal(run.read(paid), 13.5)
  assert.deepEqual(
    program.ir.inputs.map((x) => x.at),
    [1, 2, 4],
  )
})

test('A pending broadcast cannot silently change shape after an edit or rollback', () => {
  const plan = compileGame(store)
  const run = plan.prepare({ inputs: [cue(seconds(2), 'receive', cargo)] })
  const initial = run.snapshot()
  const copy = structuredClone(initial)
  copy.inputs[0].value = { ...cargo, price: 201 }
  assert.deepEqual(problem(run.rollback(copy), 'snapshot.invalid').path, ['inputs', 0, 'value', 'price'])
  problem(
    run.edit(despawn('Shop'), spawn(entity('Other', when(event('receive'), emit('unexpected'))))),
    'ecs.replayTarget',
  )
  assert.deepEqual(run.snapshot(), initial)
  run.advanceTo(2)
  assert.equal(run.read(paid), 7.5)
  value(run.edit(despawn('Shop'), spawn(entity('Other', when(event('receive'), emit('other'))))))
  const restored = value(compileGame(run.ir).tryRestore(run.snapshot()))
  assert.equal(restored.send('receive', 3)[0].name, 'other')
  const changed = dynamic(system('Watch', matching('unassigned'), when(event('receive'), emit('got'))))
  problem(compileGameResult(game(store, changed)), 'input.contract')
})

test('Shared triggers restore each recipient’s own continuation after a reactive rise', () => {
  const packet = field('constructor', integerInput(0, 10))
  const signal = event('post', packet)
  const multi = game(
    ['A', 'B'].map((id) =>
      entity(
        id,
        component('n', 0),
        component('rises', 0),
        when(
          signal,
          sequence(increment('n', payload(packet)), wait(seconds(1)), increment('n', payload(packet))),
        ),
        when(above(ref('n'), 0), sequence(wait(seconds(1)), increment('rises', 1))),
      ),
    ),
  )
  const plan = compileGame(multi)
  const run = plan.create()
  problem(run.trySend('post', {}), 'input.field')
  run.send('post', { constructor: 2 })
  const resumed = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  resumed.advanceTo(1)
  assert.deepEqual(resumed.inspect().values, { 'A.n': 4, 'A.rises': 1, 'B.n': 4, 'B.rises': 1 })
  const played = plan.create({ inputs: [cue(seconds(0), 'post', { constructor: 2 })] })
  played.advanceTo(1)
  assert.deepEqual(played.snapshot(), {
    ...resumed.snapshot(),
    cursor: 1,
    inputs: [cue(seconds(0), 'post', { constructor: 2 })],
  })
})

test('Authority and scalar command bindings reject an incompatible shape, while host and streamed cell inputs preserve records', async () => {
  problem(compileDomainResult(domain(store, command('stock', 'receive', 'Shop'))), 'domain.payload')
  problem(
    compileNetworkResult(network(store, replicate(stock, clientInput('Ada', 'receive')))),
    'network.payload',
  )
  const rooms = compileNetwork(network(store, replicate(stock, serverOnly()))).rooms(memoryStore())
  const host = value(await rooms.create('harbor'))
  const source = { ...cargo }
  const pending = host.send('receive', source)
  source.price = 33
  assert.equal(value(await pending)[0].value, 7.5)
  const revision = host.revision
  problem(await host.send('receive', { price: 2 }), 'input.field')
  assert.equal(host.revision, revision)
  await host.close()
  const resumed = value(await rooms.resume('harbor'))
  assert.equal(resumed.read(paid), 7.5)
  await resumed.close()
  const map = compileStreaming(streaming('Map', grid(meters(16)), chunk('shop', 0, 0, store))).open(
    memoryStore(),
  )
  value(await map.focus(0, 0))
  const shop = value(map.get('shop'))
  value(shop.send('receive', cargo))
  assert.equal(value(shop.read(paid)), 7.5)
  value(await map.suspend())
})
