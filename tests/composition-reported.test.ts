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
  dynamic,
  matching,
  system,
  detail,
  divide,
  emit,
  ensure,
  entity,
  equals,
  event,
  fail,
  field,
  game,
  guard,
  increment,
  integerInput,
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
  rule,
  seconds,
  sequence,
  set,
  spawn,
  wait,
  when,
  type EngineIssue,
  type Output,
  type Result,
} from '../packages/engine/src/composition'
import { spend } from '../packages/engine/src/gameplay'
import {
  needs,
  reads,
  plugin,
  plugins,
  provides,
  raises,
  registry,
  emits,
} from '../packages/engine/src/plugins'
import { declarationSource } from '../packages/engine/src/authoring'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}

const amount = field('amount', integerInput(1, 99))
const funds = ref('Shop', 'funds')
const missing = add(reported('required'), multiply(-1, reported('available')))
const checkout = game(
  entity(
    'Shop',
    component('funds', 9),
    rule(
      'sale',
      when(
        event('buy', amount),
        recover(
          atomic(sequence(increment(funds, -2), spend(funds, payload(amount)), emit('receipt'))),
          onError(
            'ability.resource',
            sequence(
              wait(seconds(0.25)),
              atomic(
                sequence(
                  emit('short', missing),
                  emit('ordered', payload(amount)),
                  emit('balance', funds),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    when(event('deposit'), increment(funds, payload())),
  ),
)

test('Two rejected payments retain different shortages through a deposit, checkpoint, ECS relocation and replay', () => {
  for (const doc of [
    checkout,
    JSON.parse(JSON.stringify(checkout)),
    parse(stringify(checkout, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(doc)
    const row = plan.graph.rules[0]
    assert.deepEqual(
      row.reported?.map((r) => [r.id, r.optional, r.handler]),
      [
        ['required', false, row.handlers[0].path],
        ['available', false, row.handlers[0].path],
      ],
    )
    const log: Output[] = []
    const start = plan.create({ onEmit: (x) => log.push(x) })
    start.send('buy', { amount: 10 })
    assert.equal(start.read(funds), 9)
    start.advanceToTick(50000)
    start.send('deposit', 1)
    start.send('buy', { amount: 12 })
    start.advanceToTick(100000)
    const saved = JSON.parse(JSON.stringify(start.snapshot()))
    const replayed: Output[] = []
    const copy = plan.restore(saved, { onEmit: (x) => replayed.push(x) })
    read(copy.edit(spawn(entity('Cart', component('funds', 50)))))
    for (const branch of [start, copy]) {
      branch.send('deposit', 20)
      branch.advanceToTick(300000)
      assert.equal(branch.read(funds), 30)
      branch.dispose()
    }
    assert.deepEqual(
      log.map((x) => [x.time, x.name, x.value]),
      [
        [0.25, 'short', 3],
        [0.25, 'ordered', 10],
        [0.25, 'balance', 30],
        [0.3, 'short', 4],
        [0.3, 'ordered', 12],
        [0.3, 'balance', 30],
      ],
    )
    assert.deepEqual(replayed, log)
    const trace = read(
      plan.replay({
        through: 0.3,
        inputs: [
          cue(seconds(0), 'buy', { amount: 10 }),
          cue(seconds(0.05), 'deposit', 1),
          cue(seconds(0.05), 'buy', { amount: 12 }),
          cue(seconds(0.1), 'deposit', 20),
        ],
      }),
    )
    assert.deepEqual(
      [...trace].flatMap((frame) => frame.outputs),
      log,
    )
  }
})

test('Nested handlers shadow, then restore the enclosing error across protected bodies and atomic rollback', () => {
  const why = (n: number) => reject(reason('job.cancelled', detail('index', n)))
  const seen = reported('index')
  const program = game(
    entity(
      'Line',
      component('x', 0),
      when(
        event('run'),
        recover(
          why(1),
          onError(
            'job.cancelled',
            sequence(
              emit('outside', seen),
              recover(
                sequence(emit('body', seen), why(2)),
                onError('job.cancelled', atomic(sequence(emit('inside', seen), set('x', seen)))),
              ),
              emit('again', seen),
              recover(
                atomic(sequence(emit('discard', seen), set('x', seen), why(3))),
                onError('job.cancelled', emit('failure', seen)),
              ),
              emit('again', seen),
            ),
          ),
        ),
      ),
      when(changed(ref('x')), recover(why(9), onError('job.cancelled', emit('react', seen)))),
    ),
  )
  const run = compileGame(program).create()
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(
      run.send('run').map((x) => [x.name, x.value]),
      [
        ['outside', 1],
        ['body', 1],
        ['inside', 2],
        ...(i ? [] : [['react', 9]]),
        ['again', 1],
        ['failure', 3],
        ['again', 1],
      ],
    )
    assert.equal(run.read(ref('Line', 'x')), 2)
  }
})

test('Parallel waits inside two handlers cannot exchange their captured records after the heap is restored', () => {
  const job = (id: number) =>
    recover(
      reject(reason('worker.offline', detail('worker', id))),
      onError(
        'worker.offline',
        sequence(
          parallel(
            sequence(wait(seconds(0.02)), emit('send', reported('worker'))),
            sequence(wait(seconds(0.01)), emit('retry', reported('worker'))),
          ),
          emit('done', reported('worker')),
        ),
      ),
    )
  const plan = compileGame(game(entity('Queue', when(event('start'), parallel(job(1), job(2))))))
  const run = plan.create()
  run.send('start')
  const stream: Output[] = []
  const branch = plan.restore(JSON.parse(JSON.stringify(run.snapshot())), {
    onEmit: (x) => stream.push(x),
  })
  branch.advanceToTick(20000)
  assert.deepEqual(
    stream.map((x) => [x.name, x.value]),
    [
      ['retry', 1],
      ['retry', 2],
      ['send', 1],
      ['done', 1],
      ['send', 2],
      ['done', 2],
    ],
  )
})

test('Fallback is lazy, uses the event contract, and never sees the engine context, prototype or an earlier cause', () => {
  let reads = 0
  const audit = primitive({
    id: 'order.audit',
    version: 1,
    options: z.null(),
    parameters: ['units'],
    bind: () => (units) => {
      reads++
      return units + 1
    },
  })
  const item = (key: string) => reported(key, audit(null, payload(amount)))
  const plan = compileGame(
    game(
      entity(
        'Cart',
        component('zero', 0),
        when(
          event('order', amount),
          recover(
            recover(
              reject(reason('sale.rejected', detail('cost', 7))),
              onError(
                'sale.rejected',
                fail(reason('cart.denied', detail('zero', 0), detail('constructor', 12))),
              ),
            ),
            onError(
              'cart.denied',
              sequence(
                emit('zero', reported('zero', divide(1, ref('zero')))),
                emit('actual', item('constructor')),
                emit('missing', item('cost')),
                emit('private', reported('tick', 0)),
                emit('proto', reported('toString', reported('constructor'))),
              ),
            ),
          ),
        ),
      ),
    ),
    { algebra: algebra(audit) },
  )
  const run = plan.create()
  run.advanceToTick(92)
  assert.equal(reads, 0)
  assert.deepEqual(
    run.send('order', { amount: 8 }).map((x) => x.value),
    [0, 12, 9, 0, 12],
  )
  assert.equal(reads, 1)
  assert.deepEqual(plan.graph.rules[0].reads, ['Cart.zero'])
  assert.deepEqual(
    plan.graph.rules[0].reported?.map((x) => x.optional),
    [true, true, true, true, true, false],
  )
})

test('Missing information keeps its cause, records an exact source location and can itself be handled', () => {
  const effect = recover(
    reject(reason('door.closed', detail('cost', 2))),
    onError('door.closed', emit('notice', reported('fee'))),
  )
  const model = game(
    entity(
      'Gate',
      when(event('try'), effect),
      when(
        event('retry'),
        recover(effect, onError('recovery.missingDetail', emit('unknown', reported('cost', -1)))),
      ),
    ),
  )
  const plan = compileGame(model)
  const graph = read(plan.failurePaths())
  assert.deepEqual(
    graph.rules[0].unhandled.map((x) => x.code),
    ['recovery.missingDetail'],
  )
  assert.ok(graph.rules[1].handled.some((x) => x.code === 'recovery.missingDetail'))
  const run = plan.create()
  const error = failure(run.trySend('try'), 'recovery.missingDetail')
  assert.equal(error.kind, 'failure')
  assert.equal(error.phase, 'runtime')
  assert.equal(error.context.id, 'fee')
  assert.deepEqual(error.path.slice(-2), ['value', 'id'])
  assert.equal(error.cause?.code, 'door.closed')
  assert.deepEqual(error.cause.context.details, { cost: 2 })
  assert.deepEqual(graph.rules[0].unhandled[0].path, error.path)
  for (const format of ['json', 'yaml'] as const) {
    const text =
      format === 'json' ? JSON.stringify(model) : stringify(model, { aliasDuplicateObjects: false })
    const [location] = declarationSource(text, format).diagnose(error)
    assert.equal(
      text.slice(location.start.offset, location.end.offset),
      format === 'json' ? '"fee"' : 'fee',
    )
  }
  assert.deepEqual(
    run.send('retry').map((x) => x.value),
    [-1],
  )
})

test('A guard and a fresh reason both compose with captured values and failed observations stay secondary', () => {
  const problems: EngineIssue[] = []
  const run = compileGame(
    game(
      entity(
        'Yard',
        when(
          event('load'),
          recover(
            reject(reason('wagon.full', detail('room', 2))),
            onError(
              'wagon.full',
              guard(
                equals(reported('room'), 2),
                ensure(
                  equals(0, 1),
                  reason(
                    'load.rejected',
                    detail('left', add(payload(), multiply(-1, reported('room')))),
                    detail('unknown', reported('other')),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  ).create({ onError: (problem) => problems.push(problem) })
  const fault = failure(run.trySend('load', 5), 'load.rejected')
  assert.deepEqual(fault.context.details, { left: 3 })
  assert.equal(fault.context.failedDetail, 'unknown')
  assert.equal(fault.cause?.code, 'recovery.missingDetail')
  assert.equal(fault.cause.cause?.code, 'wagon.full')
  assert.ok(problems.some((x) => x.code === 'wagon.full'))
})

test('Only the lexical handler binds a reported value, including within a lazy fallback', () => {
  const at = reported('x', 0)
  const handled = recover(reject('stop'), onError('stop', emit('x', at)))
  for (const model of [
    game(entity('A', derive('y', at))),
    game(entity('A', when(equals(at, 1), emit('x')))),
    game(entity('A', when(event('start'), recover(emit('x', at), onError('stop', emit('ok')))))),
    game(entity('A', when(event('start'), sequence(handled, emit('bad', at))))),
    game(entity('A', when(event('start'), fail(reason('bad', detail('x', at)))))),
  ]) {
    const problem = failure(compileGameResult(model), 'recovery.scope')
    assert.equal(problem.phase, 'compile')
    assert.equal(problem.path.at(-1), 'id')
  }
  const plan = compileGame(game(entity('A', component('value', 0))))
  failure(plan.formula('A', at), 'recovery.scope')
  const unused = reported('x', ref('nonexistent'))
  const invalid = game(
    entity(
      'A',
      when(
        event('start'),
        recover(reject(reason('stop', detail('x', 1))), onError('stop', emit('x', unused))),
      ),
    ),
  )
  assert.deepEqual(failure(compileGameResult(invalid), 'composition.invalid').path.slice(-2), [
    'fallback',
    'component',
  ])
})

test('Plugin capabilities inspect fallback dependencies before a matching ECS row exists', () => {
  const feature = defineFeature(z.strictObject({}), () =>
    dynamic(
      system(
        'Redirect',
        matching('active'),
        when(
          event('run'),
          recover(
            reject('route.closed'),
            onError('route.closed', emit('redirect', reported('distance', ref('secret')))),
          ),
        ),
      ),
    ),
  )
  const catalog = registry(
    plugin(
      'station',
      1,
      provides('redirect', feature, reads('active'), raises('route.closed'), emits('redirect')),
    ),
  )
  const result = catalog
    .link(plugins(needs('station', 1)))
    .features.expandResult({ version: 1, compose: [{ use: 'redirect', options: {} }] })
  const error = failure(result, 'feature.expand')
  assert.equal(error.cause?.code, 'plugin.access')
  assert.equal(error.cause.context.name, 'secret')
  assert.deepEqual((error.cause.context.fragmentPath as string[]).slice(-2), ['value', 'fallback'])
})
