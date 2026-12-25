import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  attribute,
  component,
  entity,
  equals,
  event,
  clock,
  metrics,
  random,
  runtime,
  scene,
  testing,
  when,
  world,
  sequence,
  parallel,
  snapshot,
  type Processor,
} from '../packages/engine/src/public'

const target = world.ref('A')
const project = runtime.define(
  world.define(
    'battle',
    entity.define(
      'player',
      component.health(100),
      when(event.received('damage'), attribute.subtract('health', event.value())),
    ),
  ),
  world.instance('A', 'battle', clock.manual(), random.seed(42)),
)
const turn = sequence(event.post(target, 'damage', 20), world.step(target))
const expectHealth = (n: number) => testing.expect(equals(attribute.ref('player.health'), n))
const fixture = testing.given(project, target)
const damage = testing.define('damage', fixture, testing.when(turn), expectHealth(80))

test('YAML and DSL runtime tests reuse the same immutable report and isolated game state', () => {
  const yaml = parse(readFileSync('examples/multi-world-runtime/damage.tests.yaml', 'utf8'))
  const suite = testing.suite(damage)
  assert.deepEqual(testing.readTests(yaml), suite)
  const plan = testing.compileTests(suite)
  const report = plan.run()
  assert.ok(report.passed)
  assert.deepEqual(report, testing.runTests(yaml))
  assert.deepEqual(report, plan.run('damage'))
  assert.deepEqual(report, testing.testReportSchema.parse(report))
  assert.deepEqual(report.cases[0].trace, [{ tick: 16667, cursor: 0, values: { 'player.health': 80 } }])
  assert.equal(report.cases[0].seed, 42)
  assert.ok(Object.isFrozen(damage.when))
  assert.throws(() => plan.replay('damage'), /test.notWorld/)
  assert.throws(() => testing.given(project, world.ref('A', 7)))
})

test('a wrong expectation reports the original condition while a broken operation fails at compile', () => {
  const mismatch = testing.define('mismatch', fixture, turn, expectHealth(100))
  const plan = testing.compileTests(testing.suite(mismatch, damage))
  const report = plan.run()
  assert.deepEqual(
    report.cases.map((row) => row.status),
    ['failed', 'passed'],
  )
  const [failure] = report.cases[0].failures
  assert.equal(failure.expected, 100)
  assert.equal(failure.actual, 80)
  assert.deepEqual(failure.path, ['tests', 0, 'checks', 0])
  assert.ok(plan.run('damage').passed)
  assert.deepEqual(testing.testReportSchema.parse(report), report)
  for (const [spec, path] of [
    [
      testing.define('bad', fixture, world.step(world.ref('missing')), expectHealth(1)),
      ['when', 'target', 'id'],
    ],
    [
      testing.define('bad', fixture, turn, testing.expect(equals(attribute.ref('other.hp'), 1))),
      ['checks', 0, 'condition', 'left'],
    ],
    [testing.define('bad', fixture, world.dispose(target), expectHealth(1)), ['given', 'target', 'id']],
  ] as const) {
    const bad = testing.compileTestsResult(testing.suite(spec))
    assert.ok(!bad.ok)
    assert.deepEqual(bad.error.path, ['tests', 0, ...path])
  }
  const aborted = plan.run({ id: 'damage', signal: AbortSignal.abort() })
  assert.equal(aborted.cases[0].status, 'cancelled')
  assert.deepEqual(testing.testReportSchema.parse(aborted), aborted)
})

test('static analysis resolves snapshot dependencies and rejects either ordering of conflicting siblings', () => {
  const save = snapshot.capture(target, 'base')
  const copy = (id: string) => snapshot.restore(snapshot.ref('base'), world.instance(id, 'battle'))
  const program = sequence(save, parallel(copy('copyA'), copy('copyB')))
  const result = runtime.analyze(project, program)
  assert.deepEqual(result.steps[0], {
    op: 'snapshot.capture',
    path: ['operations', 0],
    reads: ['world/A'],
    writes: ['snapshot/base'],
  })
  assert.deepEqual(result.steps[2].reads, ['snapshot/base', 'scheduler'])
  assert.deepEqual(result.steps[2].writes, ['world/copyB'])
  assert.deepEqual(
    result,
    runtime.analyze(runtime.compile(project), JSON.parse(JSON.stringify(program))),
  )
  for (const mixed of [
    parallel(copy('C'), runtime.advance(1)),
    parallel(runtime.advance(1), copy('C')),
  ]) {
    assert.throws(() => runtime.analyze(project, sequence(save, mixed)), /conflict/)
  }
  const session = runtime.run(project)
  try {
    for (const operation of [
      parallel(world.dispose(target), runtime.advance(1)),
      parallel(runtime.advance(1), world.dispose(target)),
    ]) {
      assert.throws(() => runtime.analyze(project, operation), /conflict/)
      assert.throws(() => runtime.execute(session, operation), /conflict/)
    }
    assert.equal(runtime.observe(session).worlds.length, 1)
    runtime.execute(session, program)
    assert.equal(runtime.observe(session).worlds.length, 3)
  } finally {
    runtime.close(session)
  }
})

test('host implementations stay out of the IR and unknown effects cannot claim parallel independence', () => {
  let owners = 0
  const sensor: Processor = {
    id: 'Sensor',
    version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => {
        owners++
        return {
          api: {},
          save: () => assert.fail('An opaque processor must not be saved'),
          dispose: () => {
            owners--
          },
        }
      },
    }),
  }
  const plain = world.define('plain', clock.manual())
  const monitored = world.define('monitored', clock.manual(), scene.place('feed', 'probe'))
  const game = { ...plain.game, processors: [{ id: 'Sensor', version: 1, parameters: {} }] }
  const source = runtime.define(
    plain,
    monitored,
    { ...world.define('external', clock.manual()), game },
    { ...scene.define('feed'), game },
    world.instance('A', 'monitored'),
    world.instance('B', 'plain'),
    world.instance('C', 'external'),
  )
  const wire = runtime.parse(runtime.serialize(source))
  const missing = runtime.validate(wire)
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'processor.missing')
  const other = runtime.validate(wire, { processors: [{ ...sensor, version: 2 }] })
  assert.ok(!other.ok)
  assert.equal(other.error.code, 'processor.version')
  const plan = runtime.compile(wire, { processors: [sensor] })
  const plainStep = world.step(world.ref('B'))
  const detach = scene.unload(target, 'probe')
  const attach = scene.load(target, scene.place('feed', 'second'))
  const externalStep = world.step(world.ref('C'))
  for (const op of [world.step(target), externalStep, attach, detach]) {
    assert.ok(runtime.analyze(plan, op).steps[0].writes.includes('host/*'))
    assert.throws(() => runtime.analyze(plan, parallel(plainStep, op)), /conflict/)
    assert.throws(() => runtime.analyze(plan, parallel(op, plainStep)), /conflict/)
  }
  assert.equal(owners, 0)
  const session = runtime.run(plan)
  try {
    assert.equal(owners, 2)
    assert.throws(() => runtime.execute(session, parallel(plainStep, detach)), /conflict/)
    assert.throws(() => runtime.execute(session, snapshot.capture(target)), /unsupported/)
    assert.equal(owners, 2)
    assert.equal(runtime.query(session, world.inspect(world.ref('B'))).steps, 0)
    runtime.execute(session, sequence(detach, parallel(plainStep, world.step(target)), externalStep))
    assert.equal(owners, 1)
    assert.deepEqual(
      runtime.observe(session).worlds.map((w) => w.steps),
      [1, 1, 1],
    )
  } finally {
    runtime.close(session)
  }
  assert.equal(owners, 0)
})

test('a portable metric declaration follows the snapshot, then measures each branch independently', () => {
  const book = metrics.metricProcessor('Combat').declare({
    owner: 'battle',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'world',
      instruments: [metrics.counter('damage')],
      views: [{ id: 'total', metric: 'damage', op: 'sum' }],
    },
    collectors: [{ output: 'hit', write: { kind: 'increment', metric: 'damage', value: 'output' } }],
  })
  const source = runtime.define(
    world.define(
      'battle',
      clock.manual(),
      entity.define('archer', when(event.received('attack'), event.emit('hit', event.value()))),
      book,
    ),
    world.instance('A', 'battle'),
  )
  const branch = world.ref('B')
  const strike = (ref: world.Ref, amount: number) =>
    sequence(event.post(ref, 'attack', amount), world.step(ref))
  const split = sequence(
    strike(target, 10),
    snapshot.capture(target, 'base'),
    snapshot.restore(snapshot.ref('base'), world.instance('B', 'battle')),
  )
  const turns = parallel(strike(target, 5), strike(branch, 20))
  const plan = runtime.compile(runtime.parse(runtime.serialize(source)))
  const access = runtime.analyze(plan, sequence(split, turns))
  assert.ok(access.steps.every(({ writes }) => !writes.includes('host/*')))
  const session = runtime.run(plan)
  try {
    runtime.execute(session, split)
    const read = (ref: world.Ref) => runtime.query(session, world.metrics(ref, 'Combat'))
    const before = read(target)
    assert.equal(before.owner, 'battle')
    assert.equal(before.values.total, 10)
    assert.ok(Object.isFrozen(before.values))
    assert.deepEqual(before, read(branch))
    assert.throws(() => runtime.query(session, world.metrics(target)), /processor.missing/)
    runtime.execute(session, turns)
    assert.deepEqual(
      [before.values.total, read(target).values.total, read(branch).values.total],
      [10, 15, 30],
    )
    assert.equal(runtime.describe(session).revision, 0)
    assert.deepEqual(
      runtime.dispatch(
        session,
        JSON.parse(JSON.stringify({ verb: 'query', query: world.metrics(branch, 'Combat') })),
      ),
      { ok: true, value: read(branch) },
    )
  } finally {
    runtime.close(session)
  }
})
