import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import * as engine from '../packages/engine/src/composition'
import {
  algebra,
  primitive,
  game,
  entity,
  component,
  when,
  event,
  ref,
  set,
  payload,
  divide,
  sequence,
  parallel,
  atomic,
  reject,
  fail,
  recover,
  onError,
  emit,
  wait,
  seconds,
  after,
  compileGame,
  errorSchema,
  immuneWhen,
  above,
  chance,
  P,
  increment,
  type Effect,
  type EngineIssue,
} from '../packages/engine/src/composition'

const pressure = ref('Airlock', 'pressure')
const door = (act: Effect) =>
  game(
    entity(
      'Airlock',
      component('pressure', 4),
      when(event('cycle'), act),
      when(event('reset'), set('pressure', 5)),
    ),
  )
const lock = parallel(
  set('pressure', 0),
  emit('vent'),
  reject('suit.missing'),
  after(seconds(1), emit('open')),
  emit('pump', divide(2, payload())),
)
test('Parallel preparation reports every independent failure in declaration order without committing sibling effects', () => {
  const reader = declarationReader(compileGame)
  const source = door(sequence(emit('start'), lock, emit('finish')))
  const results: EngineIssue[] = []
  for (const plan of [
    compileGame(source),
    reader.json(JSON.stringify(source)),
    reader.yaml(stringify(source)),
  ]) {
    const log: string[] = []
    const run = plan.create({ onEmit: (o) => log.push(o.name), onError: (e) => results.push(e) })
    const r = run.trySend('cycle', 0)
    assert.ok(!r.ok)
    assert.equal(r.error.code, 'parallel.failed')
    assert.equal(r.error.kind, 'failure')
    const data = errorSchema.parse(JSON.parse(JSON.stringify(r.error)))
    const report = engine.parallelReport(data)!
    assert.deepEqual(report.path, r.error.path)
    assert.deepEqual(
      report.branches.map((b) => b.status),
      ['ready', 'ready', 'failed', 'pending', 'failed'],
    )
    const errors = report.branches.flatMap((b) => (b.status === 'failed' ? [b.error] : []))
    assert.deepEqual(
      errors.map((e) => e.code),
      ['suit.missing', 'math.divideByZero'],
    )
    assert.deepEqual(
      errors.map((e) => e.path.slice(report.path.length)),
      [
        ['effects', 2],
        ['effects', 4, 'value'],
      ],
    )
    assert.ok(plan.graph.rules[0].failures.some((f) => f.code === 'parallel.failed'))
    assert.equal(run.inspect().waiting, 0)
    assert.equal(run.read(pressure), 4)
    run.advanceTo(2)
    assert.deepEqual(log, ['start'])
    run.send('reset')
    assert.equal(run.read(pressure), 5)
  }
  assert.equal(results.length, 3)
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[0], results[2])
})

test('Single rejection keeps its selector, multiple failures need an explicit aggregate handler', () => {
  const errors: EngineIssue[] = []
  const plan = compileGame(
    door(
      recover(
        lock,
        onError('suit.missing', emit('suit')),
        onError('parallel.failed', emit('emergency')),
      ),
    ),
  )
  const run = plan.create({ onError: (e) => errors.push(e) })
  assert.deepEqual(
    run.send('cycle', 1).map((o) => o.name),
    ['suit'],
  )
  assert.deepEqual(
    run.send('cycle', 0).map((o) => o.name),
    ['emergency'],
  )
  assert.deepEqual(
    errors.map((e) => e.code),
    ['suit.missing', 'parallel.failed'],
  )
  assert.equal(engine.parallelReport(errors[0])?.branches[2].status, 'failed')
  assert.equal(engine.parallelReport(engine.issue('sample')), undefined)
  const once = compileGame(door(recover(lock, onError('suit.missing', emit('wrong')))))
    .create()
    .trySend('cycle', 0)
  assert.equal(!once.ok && once.error.code, 'parallel.failed')
})

test('Nested branches retain their own paths across atomic rollback and a failed recovery', () => {
  const nested = parallel(
    emit('locked'),
    parallel(reject('suit.open'), reject('mask.open')),
    fail('gas.off'),
  )
  const run = compileGame(
    door(
      recover(
        atomic(sequence(increment('pressure', 1), nested)),
        onError('parallel.failed', fail('escape.blocked')),
      ),
    ),
  ).create()
  const outcome = run.trySend('cycle')
  assert.ok(!outcome.ok)
  assert.equal(outcome.error.code, 'escape.blocked')
  const outer = engine.parallelReport(outcome.error.cause!)!
  const inner = outer.branches[1]
  assert.ok(inner.status === 'failed')
  assert.equal(inner.error.kind, 'rejection')
  assert.deepEqual(
    engine.parallelReport(inner.error)?.branches.map((b) => b.status === 'failed' && b.error.code),
    ['suit.open', 'mask.open'],
  )
  assert.equal(run.read(pressure), 4)
})

test('A broken host operation stops the whole run even when a sibling rejection has a handler', () => {
  const broken = primitive({
    id: 'meter.broken',
    version: 1,
    parameters: [],
    options: z.null(),
    bind: () => () => NaN,
  })
  const plan = compileGame(
    door(
      recover(
        parallel(reject('suit.open'), emit('x', broken(null)), fail('later')),
        onError('suit.open', emit('hint')),
        onError('parallel.failed', emit('ignore')),
      ),
    ),
    { algebra: algebra(broken) },
  )
  const run = plan.create()
  const outcome = run.trySend('cycle')
  assert.ok(!outcome.ok)
  assert.equal(outcome.error.kind, 'invariant')
  assert.equal(outcome.error.code, 'operation.contract')
  assert.deepEqual(
    engine.parallelReport(outcome.error)?.branches.map((b) => b.status),
    ['failed', 'failed', 'skipped'],
  )
  assert.deepEqual(run.trySend('reset'), outcome)
  assert.deepEqual(run.tryAdvanceTo(run.time), outcome)
})

test('Immunity excludes the protected body before random choice or an independent failure', () => {
  const plan = compileGame(
    door(immuneWhen(above(ref('pressure'), 1), chance(P(1), fail('unreachable')))),
  )
  const run = plan.create()
  const r = run.trySend('cycle')
  assert.ok(!r.ok)
  assert.equal(r.error.code, 'effect.immune')
  assert.deepEqual(run.snapshot().streams, [])
})

test('A wide rejection retains all 64 source paths without fabricating a chain of causes', () => {
  const prepare = parallel(...Array.from({ length: 64 }, (_, i) => reject('locker.unavailable' + i)))
  const run = compileGame(door(sequence(wait(seconds(1)), prepare, emit('dead')))).create()
  run.send('cycle')
  const r = run.tryAdvanceTo(1)
  assert.ok(!r.ok)
  assert.equal(r.error.kind, 'rejection')
  assert.equal(r.error.code, 'parallel.failed')
  assert.equal(r.error.cause, undefined)
  assert.equal(run.inspect().waiting, 0)
  const report = engine.parallelReport(r.error)!
  assert.deepEqual(
    report.branches.map((b) => b.status === 'failed' && b.error.path.at(-1)),
    Array.from({ length: 64 }, (_, i) => i),
  )
})

test('Legal nesting remains portable through a delayed recovery with the original branch paths', () => {
  let tree = fail('seam.broken')
  for (let i = 0; i < 20; i++) tree = parallel(tree, emit('unused'))
  const source = door(recover(tree, onError('seam.broken', after(seconds(1), fail('backup.broken')))))
  const plan = compileGame(source)
  const run = plan.create()
  assert.equal(run.trySend('cycle').ok, true)
  const resumed = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  const result = resumed.tryAdvanceTo(1)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'backup.broken')
  let original = result.error.cause!
  for (let depth = 0; depth < 20; depth++) {
    const report = engine.parallelReport(original)!
    const branch = report.branches[0]
    assert.ok(branch.status === 'failed')
    assert.equal(report.branches[1].status, 'ready')
    assert.deepEqual(report.path, original.path.slice(0, original.path.length - 2 * (20 - depth)))
    original = branch.error
  }
  assert.equal(original.code, 'seam.broken')
  assert.equal(engine.parallelReport(original), undefined)
})
