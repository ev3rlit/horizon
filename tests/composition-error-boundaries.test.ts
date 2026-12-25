import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  game,
  entity,
  component,
  when,
  event,
  increment,
  at,
  after,
  every,
  seconds,
  ref,
  fail,
  sequence,
  emit,
  recover,
  onError,
  atomic,
  reject,
  errorSchema,
  cue,
  type EngineIssue,
  type Result,
} from '../packages/engine/src/composition'
import { memoryStore } from '../packages/engine/src/persistence'
import { compileStreaming, streaming, grid, meters, chunk } from '../packages/engine/src/streaming'

const ir = game(
  entity(
    'Counter',
    component('stock', 10),
    when(event('buy'), increment('stock', -1)),
    when(event('refuse'), reject('order.blocked')),
    when(event('redirect'), recover(reject('order.closed'), onError('order.closed', emit('nextStore')))),
    when(event('fault'), recover(fail('store.closed'), onError('store.closed', fail('route.lost')))),
    when(event('plan'), after(seconds(1), sequence(increment('stock', -2), fail('job.failed')))),
  ),
)
const plan = compileGame(ir)
const stock = ref('Counter', 'stock')
function problem(result: Result<unknown>, code: string, committed = false) {
  if (result.ok) assert.fail(code)
  const error = result.error
  assert.deepEqual(errorSchema.parse(JSON.parse(JSON.stringify(error))), error)
  assert.equal(error.code, code)
  assert.equal(error.context.committed, committed)
  return error
}
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('Error observers distinguish choosing a handler from a terminal error, including a failing handler', () => {
  const outcomes: [string, string][] = []
  const reported: EngineIssue[] = []
  const sim = plan.create({
    onError: (error, handling) => {
      outcomes.push([error.code, handling])
      reported.push(error)
    },
  })
  sim.send('redirect')
  const refused = problem(sim.trySend('refuse'), 'order.blocked')
  const failed = problem(sim.trySend('fault'), 'route.lost')
  assert.deepEqual(outcomes, [
    ['order.closed', 'handled'],
    ['order.blocked', 'unhandled'],
    ['store.closed', 'handled'],
    ['route.lost', 'unhandled'],
  ])
  assert.deepEqual(reported[1], refused)
  assert.deepEqual(reported[3], failed)
  assert.deepEqual(failed.cause, reported[2])
  sim.send('buy')
  assert.equal(reported.length, 4)
})

test('Chunk notices do not report a terminal error as recovered or duplicate confirmed outputs', async () => {
  const world = compileStreaming(streaming('Map', grid(meters(8)), chunk('shop', 0, 0, ir))).open(
    memoryStore(),
  )
  value(await world.focus(1, 1))
  const shop = value(world.get('shop'))
  value(shop.send('redirect'))
  problem(shop.send('refuse'), 'order.blocked')
  problem(shop.send('fault'), 'route.lost')
  assert.deepEqual(
    world.drain().map((e) => [e.kind, e.kind === 'output' ? e.output.name : e.error.code]),
    [
      ['output', 'nextStore'],
      ['recovered', 'order.closed'],
      ['unhandled', 'order.blocked'],
      ['recovered', 'store.closed'],
      ['unhandled', 'route.lost'],
    ],
  )
  assert.deepEqual(world.drain(), [])
})

test('Validation, startup, reads and dispatch have non-throwing counterparts with precise codes', () => {
  const invalid = problem(plan.tryCreate({ seed: -1 }), 'runtime.seed')
  assert.equal(invalid.phase, 'validation')
  assert.deepEqual(invalid.path, ['seed'])
  const input = problem(plan.tryPrepare({ inputs: [cue(seconds(0), 'lost')] }), 'input.event')
  assert.equal(input.phase, 'compile')
  assert.deepEqual(input.path, ['inputs', 0])
  assert.equal(input.context.event, 'lost')
  const payload = problem(plan.tryPrepare({ inputs: [cue(seconds(0), 'buy', NaN)] }), 'schema.invalid')
  assert.deepEqual(payload.path, ['inputs', 0, 'value'])
  const start = compileGame(game(entity('Stall', when(at(seconds(0)), fail('stall.closed')))))
  problem(start.tryCreate(), 'stall.closed')
  assert.equal(value(start.tryPrepare()).nextTick, 0)
  const sim = value(plan.tryCreate())
  const original = value(sim.trySnapshot())
  const unknown = problem(sim.trySend('missing'), 'input.event')
  assert.equal(unknown.kind, 'rejection')
  assert.equal(unknown.context.event, 'missing')
  assert.deepEqual(unknown.path, ['event'])
  assert.equal(problem(sim.trySend('buy', 1, 'Other'), 'input.event').context.entity, 'Other')
  for (const amount of [Infinity, NaN, -Infinity]) problem(sim.trySend('buy', amount), 'input.value')
  const slot = problem(sim.tryRead(ref('Counter', 'bad')), 'ecs.component')
  assert.equal(slot.context.name, 'Counter.bad')
  assert.deepEqual(value(sim.trySnapshot()), original)
  let entered = false
  sim.subscribe(stock, () => {
    entered = true
    problem(sim.trySend('buy'), 'runtime.busy')
    problem(sim.trySnapshot(), 'runtime.busy')
    assert.equal(value(sim.tryRead(stock)), 9)
  })
  value(sim.trySend('buy'))
  assert.ok(entered)
  sim.dispose()
  assert.equal(problem(sim.trySnapshot(), 'runtime.disposed').kind, 'cancelled')
  problem(sim.tryRead(stock), 'runtime.disposed')
})

test('A scheduler limit is a clean refusal. An interrupted timer or continuation reports its own stage commits', () => {
  const burst = compileGame(
    game(entity('Depot', component('goods', 0), when(every(seconds(0.001)), increment('goods', 1)))),
  )
  const excessive = burst.create()
  const limit = problem(excessive.tryAdvanceTo(101), 'schedule.limit')
  assert.equal(limit.context.limit, 100000)
  assert.equal(limit.kind, 'rejection')
  assert.equal(excessive.time, 0)
  value(excessive.tryAdvanceTo(0.002))
  assert.equal(excessive.read(ref('Depot', 'goods')), 2)
  const run = plan.create()
  run.send('plan')
  const job = problem(run.tryAdvanceTo(1), 'job.failed', true)
  assert.equal(job.context.consumed, true)
  assert.equal(job.context.source, 'continuation')
  assert.equal(run.read(stock), 8)
  value(run.tryAdvanceTo(1))
  assert.equal(run.read(stock), 8)
  for (const atomicity of [true, false]) {
    const body = sequence(increment('stock', -1), fail('gate.closed'))
    const timed = compileGame(
      game(
        entity('Counter', component('stock', 7), when(at(seconds(1)), atomicity ? atomic(body) : body)),
      ),
    ).create()
    const error = problem(timed.tryAdvanceTo(1), 'gate.closed', !atomicity)
    assert.equal(error.context.source, 'timer')
    assert.equal(error.context.consumed, true)
    assert.equal(timed.read(stock), atomicity ? 7 : 6)
    assert.equal(timed.nextTick, null)
  }
})

test('Replay progress is separate from identical input diagnostics and includes the rejected entry', () => {
  const run = plan.create({
    inputs: [cue(seconds(1), 'buy'), cue(seconds(1), 'refuse'), cue(seconds(1), 'buy')],
  })
  const rejected = problem(run.tryAdvanceTo(1), 'order.blocked')
  assert.equal(run.replayCursor, 2)
  assert.equal(rejected.context.source, 'input')
  assert.equal(run.read(stock), 9)
  value(run.tryAdvanceTo(1))
  assert.equal(run.read(stock), 8)
  const sample = problem(run.trySend('refuse'), 'order.blocked')
  assert.equal(run.replayCursor, 3)
  assert.deepEqual(sample, rejected)
})
