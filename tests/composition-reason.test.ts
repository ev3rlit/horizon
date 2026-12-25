import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { declarationSource } from '../packages/engine/src/authoring'
import { parse, stringify } from 'yaml'
import {
  add,
  algebra,
  atomic,
  atLeast,
  compileGame,
  compileGameResult,
  component,
  compose,
  cue,
  defineFeature,
  detail,
  divide,
  dynamic,
  emit,
  ensure,
  entity,
  equals,
  err,
  errorDetails,
  event,
  fail,
  field,
  game,
  gameResult,
  flatMap,
  gameTick,
  increment,
  integerInput,
  issue,
  matching,
  onError,
  parallel,
  parallelReport,
  payload,
  primitive,
  reason,
  recover,
  ref,
  reject,
  related,
  relation,
  rule,
  seconds,
  sequence,
  set,
  system,
  wait,
  when,
  type EngineIssue,
  type Result,
} from '../packages/engine/src/composition'
import {
  needs,
  plugin,
  plugins,
  provides,
  raises,
  reads,
  registry,
} from '../packages/engine/src/plugins'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}

test('Authored rejection data captures the failing stage before rollback and is identical after recording or restore', () => {
  const amount = field('amount', integerInput(1, 10))
  const balance = related('payer', 'grain')
  const price = add(payload(amount), 1)
  const amounts = compose(detail('available', balance), detail('required', price))
  const short = reason('mill.short', amounts, detail('checkedAt', gameTick()))
  const pay = ensure(atLeast(balance, price), short)
  const ir = game(
    entity('Depot', component('grain', 6)),
    entity(
      'Mill',
      relation('payer', 'Depot'),
      rule(
        'sale',
        when(
          event('grind', amount),
          atomic(sequence(increment(balance, -2), emit('open'), pay, emit('flour', price))),
        ),
      ),
    ),
  )
  assert.deepEqual(reject('mill.short'), reject(reason('mill.short')))
  assert.deepEqual(onError(short, emit('hint')), onError('mill.short', emit('hint')))
  for (const data of [
    ir,
    JSON.parse(JSON.stringify(ir)),
    parse(stringify(ir, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(data)
    const run = plan.create()
    run.advanceToTick(1234)
    const before = run.snapshot()
    const restored = plan.restore(JSON.parse(JSON.stringify(before)))
    const details = { available: 4, required: 5, checkedAt: 1234 }
    for (const sim of [run, restored]) {
      const error = failure(sim.trySend('grind', { amount: 4 }), 'mill.short')
      assert.equal(error.kind, 'rejection')
      assert.equal(error.context.committed, false)
      assert.equal(error.context.rule, 'Mill#sale')
      assert.deepEqual(error.context.details, details)
      assert.ok(Object.isFrozen(error.context.details))
      assert.deepEqual(sim.snapshot(), before)
      assert.deepEqual(
        sim.send('grind', { amount: 3 }).map((x) => x.name),
        ['open', 'flour'],
      )
      sim.dispose()
    }
    const frames = [
      ...read(
        plan.replay({
          through: 0.003,
          inputs: [
            cue(seconds(0.001234), 'grind', { amount: 4 }),
            cue(seconds(0.002), 'grind', { amount: 3 }),
          ],
        }),
      ),
    ]
    assert.deepEqual(
      frames.flatMap((f) => f.diagnostics.map((d) => d.context.details)),
      [details],
    )
    assert.deepEqual(
      frames.flatMap((f) => f.outputs.map((o) => o.name)),
      ['open', 'flour'],
    )
  }
})

test('A detail samples the rejection instant without introducing feedback or waking the trigger', () => {
  const plan = compileGame(
    game(
      entity(
        'Kiln',
        component('hot', 0),
        component('count', 0),
        when(event('heat'), set('hot', 1)),
        when(event('reset'), set('count', 0)),
        rule(
          'limit',
          when(
            equals(ref('hot'), 1),
            sequence(
              increment('count', 1),
              reject(reason('kiln.stop', detail('count', ref('count')), detail('tick', gameTick()))),
            ),
          ),
        ),
      ),
    ),
  )
  const limit = plan.graph.rules.find((r) => r.id === 'Kiln#limit')!
  assert.deepEqual(limit.watches, ['Kiln.hot'])
  assert.deepEqual(limit.detailReads, ['Kiln.count', '$time'])
  assert.deepEqual(limit.reads, ['Kiln.hot', 'Kiln.count', '$time'])
  const run = plan.create()
  run.advanceToTick(10)
  const stop = failure(run.trySend('heat'), 'kiln.stop')
  assert.deepEqual(stop.context.details, { count: 1, tick: 10 })
  assert.equal(stop.context.committed, true)
  run.send('reset')
  run.advanceToTick(100)
  assert.equal(run.read(ref('Kiln', 'count')), 0)
})

test('Error values never shadow reserved context or lose their original meaning when a handler fails after waiting', () => {
  const ticket = reason(
    'pass.denied',
    detail('rule', ref('credit')),
    detail('committed', 0),
    detail('constructor', payload()),
  )
  const plan = compileGame(
    game(
      entity(
        'Gate',
        component('credit', 3),
        when(
          event('cross'),
          recover(
            reject(ticket),
            onError(
              ticket,
              sequence(
                wait(seconds(0.5)),
                fail(reason('hint.offline', detail('credit', ref('credit')))),
              ),
            ),
          ),
        ),
        when(event('deposit'), increment('credit', 2)),
      ),
    ),
  )
  const observed: EngineIssue[] = []
  const start = plan.create({ onError: (error) => observed.push(error) })
  start.send('cross', 7)
  assert.equal(observed.length, 1)
  assert.deepEqual(observed[0].context.details, { rule: 3, committed: 0, constructor: 7 })
  const copy = plan.restore(JSON.parse(JSON.stringify(start.snapshot())))
  for (const sim of [start, copy]) {
    sim.send('deposit')
    const error = failure(sim.tryAdvanceTo(0.5), 'hint.offline')
    assert.equal(error.kind, 'failure')
    assert.deepEqual(error.context.details, { credit: 5 })
    assert.equal(error.cause?.code, 'pass.denied')
    assert.deepEqual(error.cause?.context.details, observed[0].context.details)
    assert.equal(typeof error.cause?.context.rule, 'string')
    sim.dispose()
  }
})

test('A rejected calculation is a cause of the named refusal. Other handlers cannot consume the cause', () => {
  const rate = reason(
    'rate.denied',
    detail('quota', 5),
    detail('rate', divide(1, payload())),
    detail('late', 42),
  )
  const plan = compileGame(
    game(
      entity(
        'Shop',
        when(
          event('sell'),
          recover(
            reject(rate),
            onError('math.divideByZero', emit('wrong')),
            onError(rate, emit('hint')),
          ),
        ),
        when(event('buy'), fail(rate)),
      ),
    ),
  )
  const rows = read(plan.failurePaths()).rules
  assert.deepEqual(
    rows[0].handled.map((x) => x.code),
    ['rate.denied'],
  )
  assert.deepEqual(rows[0].unhandled, [])
  const observed: EngineIssue[] = []
  const run = plan.create({ onError: (error) => observed.push(error) })
  assert.equal(run.send('sell', 0)[0].name, 'hint')
  assert.equal(observed[0].code, 'rate.denied')
  assert.equal(observed[0].cause?.code, 'math.divideByZero')
  assert.deepEqual(observed[0].cause?.path.slice(-3), ['details', 1, 'value'])
  assert.deepEqual(observed[0].context.details, { quota: 5 })
  assert.equal(observed[0].context.failedDetail, 'rate')
  const broken = failure(run.trySend('buy', 0), 'rate.denied')
  assert.equal(broken.kind, 'failure')
  assert.equal(broken.cause?.code, 'math.divideByZero')
  const valid = failure(run.trySend('buy', 4), 'rate.denied')
  assert.deepEqual(valid.context.details, { quota: 5, rate: 0.25, late: 42 })
  assert.equal(valid.cause, undefined)
})

test('Only a denied use evaluates details. Cancellation and invariant violations still propagate', () => {
  let count = 0
  const probe = primitive({
    id: 'weather.gust',
    version: 1,
    options: z.null(),
    parameters: ['sample'],
    failures: [
      { code: 'weather.missing', kind: 'failure' },
      { code: 'weather.stopped', kind: 'cancelled' },
    ],
    bind: () => (sample) => {
      count++
      if (sample === -2) throw new Error('external bug')
      if (sample === -1) return err(issue('weather.stopped', { kind: 'cancelled' }))
      return err(issue('weather.missing'))
    },
  })
  const plan = compileGame(
    game(
      entity(
        'Sail',
        when(
          event('raise'),
          recover(
            ensure(
              atLeast(payload(), 1),
              reason('sail.stowed', detail('speed', probe(null, payload()))),
            ),
            onError('sail.stowed', emit('stay')),
          ),
        ),
      ),
    ),
    { algebra: algebra(probe) },
  )
  const route = read(plan.failurePaths()).rules[0]
  assert.deepEqual(
    route.handled.map((x) => x.code),
    ['sail.stowed'],
  )
  assert.deepEqual(
    route.unhandled.map((x) => x.code),
    ['weather.stopped', 'operation.contract'],
  )
  const run = plan.create()
  assert.deepEqual(run.send('raise', 1), [])
  assert.equal(count, 0)
  assert.equal(run.send('raise', 0)[0].name, 'stay')
  const cancelled = failure(run.trySend('raise', -1), 'weather.stopped')
  assert.equal(cancelled.kind, 'cancelled')
  assert.equal(cancelled.cause?.code, 'weather.stopped')
  assert.equal(cancelled.cause.cause?.code, 'sail.stowed')
  const trapped = failure(run.trySend('raise', -2), 'operation.contract')
  assert.equal(trapped.kind, 'invariant')
  let cause = trapped
  while (cause.cause) cause = cause.cause
  assert.equal(cause.code, 'sail.stowed')
  assert.equal(count, 3)
})

test('Sibling failures keep separate context and each empty reason preserves the legacy declaration', () => {
  assert.deepEqual(fail('heated'), { kind: 'fail', code: 'heated' })
  assert.deepEqual(ensure(equals(1, 2), 'invalid'), {
    kind: 'ensure',
    code: 'invalid',
    condition: equals(1, 2),
  })
  const plan = compileGame(
    game(
      entity(
        'Engine',
        when(
          event('boot'),
          parallel(
            reject(reason('parts.missing', detail('count', 3))),
            fail(reason('overheated', detail('count', 7))),
          ),
        ),
      ),
    ),
  )
  const problem = failure(plan.create().trySend('boot'), 'parallel.failed')
  assert.deepEqual(
    parallelReport(problem)?.branches.map((b) => b.status === 'failed' && b.error.context.details),
    [{ count: 3 }, { count: 7 }],
  )
})

test('Duplicate names, bad references and invalid inputs identify the exact data field, even behind a constant test', () => {
  const check = (...details: ReturnType<typeof detail>[]) =>
    flatMap(compileGameResult)(
      gameResult(
        entity('Bench', when(event('build'), ensure(equals(1, 1), reason('bench.invalid', details)))),
      ),
    )
  const repeated = check(detail('name', 1), detail('name', 2))
  assert.deepEqual(failure(repeated, 'error.duplicateDetail').path.slice(-3), ['details', 1, 'id'])
  assert.deepEqual(failure(check(detail('n', ref('missing'))), 'composition.invalid').path.slice(-4), [
    'details',
    0,
    'value',
    'component',
  ])
  assert.deepEqual(failure(check(detail('n', payload('absent'))), 'input.unknownField').path.slice(-4), [
    'details',
    0,
    'value',
    'field',
  ])
  failure(check(detail('n', divide(1, 0))), 'math.divideByZero')
  failure(check(detail('__proto__', 1)), 'schema.invalid')
  failure(check(...Array.from({ length: 33 }, (_, i) => detail('n' + i, 1))), 'schema.invalid')
})

test('A plugin has to declare every detail source even if no current ECS row can run the rule', () => {
  for (const effect of [reject, fail, (r: ReturnType<typeof reason>) => ensure(equals(1, 1), r)]) {
    const feature = defineFeature(z.strictObject({}), () =>
      dynamic(
        system(
          'Audit',
          matching('visible'),
          when(
            event('report'),
            effect(reason('audit.skip', detail('counter', add(3, related('host', 'hidden'))))),
          ),
        ),
      ),
    )
    const bank = registry(
      plugin('audit', 1, provides('counter', feature, reads('visible'), raises('audit.skip'))),
    )
    const result = bank
      .link(plugins(needs('audit', 1)))
      .features.expandResult({ version: 1, compose: [{ use: 'counter', options: {} }] })
    const error = failure(result, 'feature.expand')
    assert.equal(error.cause?.code, 'plugin.access')
    assert.equal(error.cause.context.name, 'hidden')
    assert.deepEqual((error.cause.context.fragmentPath as string[]).slice(-4), [
      'details',
      0,
      'value',
      'right',
    ])
  }
})

test('Numeric observations survive JSON even at a signed zero and cannot smuggle accessors or cycles into the plan', () => {
  const example = game(
    entity(
      'Gauge',
      when(event('scale'), fail(reason('scale.invalid', detail('absolute', divide(0, payload()))))),
    ),
  )
  const problem = failure(compileGame(example).create().trySend('scale', -1), 'scale.invalid')
  assert.deepEqual(problem.context.details, { absolute: 0 })
  const data = example.entities[0].rules[0].effects[0]
  if (!('details' in data) || !data.details) assert.fail()
  const item = data.details[0]
  let touches = 0
  Object.defineProperty(item, 'value', {
    enumerable: true,
    configurable: true,
    get() {
      touches++
      return 1
    },
  })
  const invalid = failure(compileGameResult(example), 'declaration.value')
  assert.deepEqual(invalid.path.slice(-3), ['details', 0, 'value'])
  assert.equal(touches, 0)
  Object.defineProperty(item, 'value', { enumerable: true, value: example })
  failure(compileGameResult(example), 'declaration.cycle')
})

test('Only numeric fields on the actual branch are projected into a diagnostic', () => {
  const program = game(
    entity(
      'Gate',
      when(
        event('request'),
        parallel(
          reject(reason('gate.denied', detail('credit', 3))),
          fail(reason('gate.blocked', detail('objects', 2))),
        ),
      ),
    ),
  )
  const doc = declarationSource(JSON.stringify(program), 'json')
  const problem = failure(compileGame(program).create().trySend('request'), 'parallel.failed')
  const list = doc.diagnose(problem)
  assert.deepEqual(
    list.map((d) => [d.code, d.details]),
    [
      ['parallel.failed', undefined],
      ['gate.denied', { credit: 3 }],
      ['gate.blocked', { objects: 2 }],
    ],
  )
  assert.equal(Object.isFrozen(list[1].details), true)
  const sample = issue('counter.low', {
    context: { details: { constructor: 3, rule: 9 }, privateNote: 'local' },
  })
  const projection = errorDetails(JSON.parse(JSON.stringify(sample)))
  assert.deepEqual(projection, { constructor: 3, rule: 9 })
  assert.ok(Object.isFrozen(projection))
  const [row] = doc.diagnose(sample)
  assert.doesNotMatch(JSON.stringify(row), /privateNote|local/)
  for (const details of [
    true,
    'not numeric',
    [],
    { max: '5' },
    { 'not an id': 1 },
    Object.fromEntries(Array.from({ length: 33 }, (_, n) => ['p' + n, n])),
  ]) {
    const irregular = issue('custom', { context: { details } })
    assert.equal(errorDetails(irregular), undefined)
    assert.equal(doc.diagnose(irregular)[0].details, undefined)
  }
})
