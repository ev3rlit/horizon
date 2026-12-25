import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { stringify, parse } from 'yaml'
import {
  add,
  algebra,
  atomic,
  changed,
  compileGame,
  compileGameResult,
  component,
  cue,
  defineFeature,
  derive,
  despawn,
  spawn,
  detail,
  divide,
  dynamic,
  emit,
  entity,
  equals,
  event,
  fail,
  field,
  game,
  guard,
  increment,
  integerInput,
  local,
  matching,
  multiply,
  onError,
  parallel,
  payload,
  primitive,
  reason,
  recover,
  ref,
  reject,
  reported,
  restoreGameResult,
  seconds,
  sequence,
  set,
  system,
  wait,
  when,
  withValue,
  type Effect,
  type Expression,
  type Local,
  type Output,
  type Result,
  type Snapshot,
} from '../packages/engine/src/composition'
import { needs, reads, plugin, plugins, provides, registry, emits } from '../packages/engine/src/plugins'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const stock = ref('Store', 'stock'),
  sent = ref('Store', 'sent')
const half: Local = local('half')
const move = (units: Expression) =>
  atomic(sequence(increment(stock, multiply(-1, units)), increment(sent, units)))
const current = divide(stock, 2)
const shop = (effect: Effect) =>
  game(entity('Store', component('stock', 100), component('sent', 0), when(event('send'), effect)))

test('Moving half of current inventory captures once per order, ordinary expressions still read live', () => {
  const live = compileGame(shop(move(current))).create()
  live.send('send')
  assert.deepEqual([live.read(stock), live.read(sent)], [50, 25])
  const doc = shop(withValue(half, current, move(half)))
  for (const source of [
    doc,
    JSON.parse(JSON.stringify(doc)),
    parse(stringify(doc, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(source)
    const row = plan.graph.rules[0]
    assert.deepEqual(
      row.bindings?.map((x) => [x.id, x.uses.length]),
      [['half', 2]],
    )
    assert.deepEqual(row.bindings?.[0].path.slice(-2), ['effects', 0])
    // Both increments read the previous balance. Only the binding samples "half".
    assert.deepEqual(row.reads, ['Store.stock', 'Store.sent'])
    assert.deepEqual(row.writes, ['Store.stock', 'Store.sent'])
    const run = plan.create()
    for (const balance of [50, 25, 12.5]) {
      run.send('send')
      assert.deepEqual([run.read(stock), run.read(sent)], [balance, 100 - balance])
    }
  }
})

const price = ref('Desk', 'price')
const units = field('units', integerInput(1, 20))
const quote = local('quote')
const line = (at: number) => sequence(wait(seconds(at)), emit('bill', quote), emit('rate', price))
const orders = game(
  entity('Queue'),
  entity(
    'Desk',
    component('price', 5),
    when(
      event('order', units),
      withValue(
        quote,
        multiply(price, payload(units)),
        sequence(parallel(line(0.2), line(0.3)), emit('complete', quote)),
      ),
    ),
    when(event('price'), set(price, payload())),
  ),
)

test('Two orders retain independent prices across shared joins, changed input, relocation, restore and replay', () => {
  const plan = compileGame(orders)
  const log: Output[] = [],
    copyLog: Output[] = []
  const run = plan.create({ onEmit: (x) => log.push(x) })
  run.send('order', { units: 3 })
  run.advanceToTick(50000)
  run.send('price', 7)
  run.send('order', { units: 4 })
  run.send('price', 11)
  const snapshot: Snapshot = JSON.parse(JSON.stringify(run.snapshot()))
  assert.deepEqual(
    snapshot.flow.nodes.flatMap((x) => (x.kind === 'binding' ? [x.value] : [])),
    [15, 28],
  )
  const copy = plan.restore(snapshot, { onEmit: (x) => copyLog.push(x) })
  read(copy.edit(despawn('Queue')))
  for (const world of [run, copy]) world.advanceToTick(350000)
  assert.deepEqual(
    log.map((x) => [x.time, x.name, x.value]),
    [
      [0.2, 'bill', 15],
      [0.2, 'rate', 11],
      [0.25, 'bill', 28],
      [0.25, 'rate', 11],
      [0.3, 'bill', 15],
      [0.3, 'rate', 11],
      [0.3, 'complete', 15],
      [0.35, 'bill', 28],
      [0.35, 'rate', 11],
      [0.35, 'complete', 28],
    ],
  )
  assert.deepEqual(copyLog, log)
  const trace = read(
    plan.replay({
      through: 0.35,
      inputs: [
        cue(seconds(0), 'order', { units: 3 }),
        cue(seconds(0.05), 'price', 7),
        cue(seconds(0.05), 'order', { units: 4 }),
        cue(seconds(0.05), 'price', 11),
      ],
    }),
  )
  assert.deepEqual(
    [...trace].flatMap((x) => x.outputs),
    log,
  )
})

test('A shadow initializer sees its outer value. Handler, atomic, reactive and nested scopes unwind independently', () => {
  const tax = local('tax')
  const charge = atomic(
    sequence(
      set(stock, 0),
      fail(reason('overdrawn', detail('wanted', quote), detail('balance', stock))),
    ),
  )
  const receipt = atomic(
    sequence(
      emit('new', quote),
      emit('failed', reported('balance')),
      emit('outer', tax),
      emit('balance', stock),
      set(stock, quote),
    ),
  )
  const later = withValue(tax, reported('wanted'), sequence(wait(seconds(0.1)), receipt))
  const pay = withValue(
    'tax',
    5,
    withValue(quote, add(quote, tax), recover(charge, onError('overdrawn', later))),
  )
  const doc = game(
    entity(
      'Store',
      component('stock', 100),
      when(event('buy'), withValue(quote, stock, sequence(pay, emit('old', quote)))),
      when(
        changed(stock),
        withValue(quote, add(stock, 1), sequence(emit('reaction', quote), emit('again', quote))),
      ),
    ),
  )
  const plan = compileGame(doc)
  const records: Output[] = []
  const world = plan.create({ onEmit: (x) => records.push(x) })
  world.send('buy')
  assert.equal(records.length, 0)
  assert.equal(world.read(stock), 100)
  const after = plan.restore(JSON.parse(JSON.stringify(world.snapshot())), {
    onEmit: (x) => records.push(x),
  })
  after.advanceToTick(100000)
  assert.deepEqual(
    records.map((x) => [x.name, x.value]),
    [
      ['new', 105],
      ['failed', 0],
      ['outer', 105],
      ['balance', 100],
      ['reaction', 106],
      ['again', 106],
      ['old', 100],
    ],
  )
  assert.equal(after.read(stock), 105)
})

test('Local expressions are bound by syntax, never by a previous call or the occurrence of a matching component', () => {
  const good = withValue(half, 3, emit('ok', half))
  for (const doc of [
    game(entity('Store', component('half', 1), derive('out', half))),
    game(entity('Store', when(equals(half, 0), good))),
    shop(withValue(half, add(half, 1), emit('circular', half))),
    shop(sequence(good, emit('bad', half))),
    shop(parallel(good, emit('bad', half))),
    shop(recover(withValue(half, 1, fail('full')), onError('full', emit('bad', half)))),
    shop(reject(reason('bad', detail('missing', half)))),
  ]) {
    const error = failure(compileGameResult(doc), 'binding.scope')
    assert.equal(error.phase, 'compile')
    assert.equal(error.path.at(-1), 'id')
    assert.equal(error.context.id, half.id)
  }
  failure(compileGame(shop(good)).formula('Store', half), 'binding.scope')
})

test('Entering evaluates once, a skipped block never evaluates, and failed setup remains in the failure graph', () => {
  let count = 0
  const quoteFor = primitive({
    id: 'trade.quote',
    version: 1,
    options: z.null(),
    parameters: ['quantity'],
    bind: () => (quantity) => {
      count++
      return quantity * 2
    },
  })
  const group = withValue(quote, quoteFor(null, payload()), [
    emit('price', quote),
    emit('pair', add(quote, quote)),
  ])
  const engine = compileGame(shop(guard(equals(payload(), 4), group)), { algebra: algebra(quoteFor) })
  const run = engine.create()
  assert.deepEqual(run.send('send', 0), [])
  assert.equal(count, 0)
  assert.deepEqual(
    run.send('send', 4).map((x) => x.value),
    [8, 16],
  )
  assert.equal(count, 1)
  const bad = withValue(half, divide(stock, payload()), sequence(set(sent, half), reject('blocked')))
  const tried = compileGame(shop(recover(bad, onError('math.divideByZero', emit('priceMissing')))))
  const paths = read(tried.failurePaths()).rules[0]
  assert.deepEqual(
    paths.handled.map((x) => x.code),
    ['math.divideByZero'],
  )
  assert.ok(paths.unhandled.some((x) => x.code === 'blocked'))
  const attempt = tried.create()
  assert.deepEqual(
    attempt.send('send', 0).map((x) => x.name),
    ['priceMissing'],
  )
  assert.equal(attempt.read(sent), 0)
  const problem = failure(compileGame(shop(bad)).create().trySend('send', 0), 'math.divideByZero')
  assert.deepEqual(problem.path.slice(-1), ['value'])
})

test('A resumed body cannot bypass a binding or borrow a sibling declaration', () => {
  const later = (x: Local) => sequence(wait(seconds(1)), emit('quote', add(x, quote)))
  const first = withValue(half, 5, later(half))
  const second = withValue(half, 9, later(half))
  const plan = compileGame(shop(withValue(quote, 1, parallel(first, second))))
  const run = plan.create()
  run.send('send', 2)
  const saved = run.snapshot()
  const bindings = (s: Snapshot) => s.flow.nodes.filter((n) => n.kind === 'binding')
  assert.deepEqual(
    bindings(saved).map((x) => x.value),
    [1, 5, 9],
  )
  const changes: ((s: Snapshot) => void)[] = [
    (s) => {
      bindings(s)[1].path = bindings(s)[2].path
    },
    (s) => {
      bindings(s)[1].path = ['effects', 42]
    },
    (s) => {
      delete bindings(s)[2].parent
    },
    (s) => {
      bindings(s)[1].parent = bindings(s)[2].parent
    },
    (s) => {
      delete s.flow.waits[1].recovery
    },
    (s) => {
      s.flow.waits[0].recovery = s.flow.waits[1].recovery
    },
    (s) => {
      bindings(s)[0].payload = 3
    },
    (s) => {
      delete bindings(s)[2].done
    },
    (s) => {
      for (const node of s.flow.nodes) if (node.kind === 'next') delete node.recovery
    },
  ]
  for (const change of changes) {
    const altered = structuredClone(saved)
    change(altered)
    for (const outcome of [plan.tryRestore(altered), restoreGameResult(altered)]) {
      const error = failure(outcome, 'runtime.continuation')
      assert.equal(error.phase, 'validation')
      assert.equal(error.path[0], 'flow')
    }
  }
  const noPath = structuredClone(saved)
  bindings(noPath)[1].path = []
  assert.equal(failure(plan.tryRestore(noPath), 'schema.invalid').path.at(-1), 'path')
  const invalid = structuredClone(saved)
  bindings(invalid)[0].value = Infinity
  assert.equal(failure(plan.tryRestore(invalid), 'declaration.value').path.at(-1), 'value')
  const log: Output[] = []
  const resumed = plan.restore(saved, { onEmit: (x) => log.push(x) })
  resumed.advanceTo(1)
  assert.deepEqual(
    log.map((x) => x.value),
    [6, 10],
  )
  assert.deepEqual(resumed.snapshot().flow.nodes, [])
})

test('Binding expressions and their body both declare permissions even for a dynamic query with no rows', () => {
  for (const [name, initial, body] of [
    ['rate', ref('rate'), quote],
    ['fee', ref('active'), add(quote, ref('fee'))],
  ] as const) {
    const feature = defineFeature(z.strictObject({}), () =>
      dynamic(
        system(
          'Trade',
          matching('active'),
          when(event('buy'), withValue(quote, initial, emit('total', body))),
        ),
      ),
    )
    const catalog = registry(
      plugin('store', 1, provides('bill', feature, reads('active'), emits('total'))),
    )
    const result = catalog.link(plugins(needs('store', 1))).features.expandResult({
      version: 1,
      compose: [{ use: 'bill', options: {} }],
    })
    const error = failure(result, 'feature.expand')
    assert.equal(error.cause?.code, 'plugin.access')
    assert.equal(error.cause.context.name, name)
  }
})

test('Lexical mistakes do not wait until the first matching entity appears', () => {
  const dormant = (effect: Effect) =>
    game(entity('Store'), dynamic(system('Sales', matching('clerk'), when(event('buy'), effect))))
  for (const [code, bad] of [
    ['binding.scope', emit('price', quote)],
    ['binding.scope', withValue(quote, quote, emit('price', quote))],
    ['binding.scope', sequence(withValue(quote, 1, emit('first', quote)), emit('last', quote))],
    ['recovery.scope', recover(emit('price', reported('cost')), onError('blocked', emit('skip')))],
    [
      'binding.scope',
      recover(reject('blocked'), onError('blocked', emit('price', reported('cost', quote)))),
    ],
  ] as const) {
    const problem = failure(compileGameResult(dormant(bad)), code)
    assert.deepEqual(problem.path.slice(0, 4), ['systems', 0, 'rules', 0])
    assert.equal(problem.path.at(-1), 'id')
  }
  const accepted = dormant(
    withValue(
      quote,
      ref('clerk'),
      recover(
        reject(reason('blocked', detail('cost', quote))),
        onError('blocked', withValue(quote, reported('cost', quote), emit('price', quote))),
      ),
    ),
  )
  const run = compileGame(accepted).create()
  failure(run.trySend('buy'), 'input.event')
  read(run.edit(spawn(entity('Desk', component('clerk', 42)))))
  assert.equal(run.send('buy')[0].value, 42)
})
