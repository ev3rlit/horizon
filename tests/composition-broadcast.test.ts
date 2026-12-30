import test from 'node:test'
import assert from 'node:assert/strict'
import {
  add,
  after,
  boost,
  broadcastStatsSchema,
  changed,
  compileGame,
  component,
  createGameCompiler,
  cue,
  derive,
  despawn,
  divide,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  matching,
  multiply,
  numberInput,
  parallel,
  parallelReport,
  payload,
  planExplanationSchema,
  ref,
  reject,
  restoreGame,
  seconds,
  sequence,
  set,
  spawn,
  system,
  when,
  type Effect,
  type Expression,
  type Result,
  type Game,
  type Simulation,
} from '../packages/engine/src/composition'

const enabled = { optimizations: { batchBroadcast: true } }
const gain = increment('power', payload())
const meter = (i: number, initial = i) =>
  entity('M' + i, component('power', initial), derive('twice', multiply(2, ref('power'))))
function meters(n: number, effect: Effect = gain, row = (i: number) => meter(i)) {
  return game(
    Array.from({ length: n }, (_, i) => row(i)),
    system('Receive', matching('power'), when(event('charge'), effect)),
  )
}
function unwrap<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function sameRun(a: Simulation, b: Simulation, delta: number) {
  assert.deepEqual(a.trySend('charge', delta), b.trySend('charge', delta))
  assert.deepEqual(a.inspect(), b.inspect())
  assert.deepEqual(a.snapshot(), b.snapshot())
}

for (const n of [32, 1025, 8192]) {
  test('B1 · whole broadcast and observed scalar publication agree at ' + n + ' rows', () => {
    const plan = compileGame(meters(n), enabled)
    const view = planExplanationSchema.parse(unwrap(plan.explain({ topic: 'optimization' })))
    assert.deepEqual(view.broadcasts, [
      { event: 'charge', rows: n, eligible: true, path: ['systems', 0, 'rules', 0] },
    ])
    const traces: string[] = []
    const observed = plan.create({ onChange: (t) => traces.push(t.target) })
    const batched = plan.create()
    try {
      const before = batched.inspect()
      sameRun(batched, observed, 0)
      assert.deepEqual(batched.inspect(), before)
      assert.deepEqual(traces, [])
      sameRun(batched, observed, 1)
      assert.equal(traces.length, 2 * n)
      const { values, causes } = batched.inspect()
      for (let i = 0; i < n; i++) {
        const prefix = 'M' + i + '.'
        assert.equal(values[prefix + 'power'], i + 1)
        assert.equal(values[prefix + 'twice'], 2 * (i + 1))
        assert.equal(causes[prefix + 'power'], 'Receive/M' + i + '#0')
        assert.equal(causes[prefix + 'twice'], prefix + 'twice')
        assert.equal(traces[2 * i], prefix + 'power')
        assert.equal(traces[2 * i + 1], prefix + 'twice')
      }
      assert.deepEqual(broadcastStatsSchema.parse(batched.broadcastStats()), {
        batch: 2,
        scalar: 0,
        rows: 2 * n,
        peakBytes: n * 16,
        last: 'batch',
      })
      assert.equal(observed.broadcastStats().excluded?.reason, 'observer')
      assert.equal(observed.broadcastStats().scalar, 2)
    } finally {
      observed.dispose()
      batched.dispose()
    }
  })
}

test('B2 · derived overflow retries once from untouched rows, committing only the prefix', () => {
  const first = Number.MAX_VALUE / 4
  const source = meters(32, gain, (i) => meter(i, i === 1 ? Number.MAX_VALUE / 2 : i))
  const a = compileGame(source, enabled).create()
  const b = compileGame(source).create()
  try {
    const result = a.trySend('charge', first)
    assert.deepEqual(result, b.trySend('charge', first))
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'math.nonFinite')
    assert.deepEqual(result.error.path, ['entities', 1, 'components', 1, 'value'])
    assert.equal(result.error.context.committed, true)
    assert.equal(result.error.context.rule, 'Receive/M1#0')
    assert.deepEqual(a.inspect(), b.inspect())
    const { values, causes } = a.inspect()
    for (let i = 0; i < 32; i++) {
      const expected = i === 0 ? first : i === 1 ? Number.MAX_VALUE / 2 : i
      assert.equal(values['M' + i + '.power'], expected)
      assert.equal(values['M' + i + '.twice'], expected * 2)
      assert.equal(causes['M' + i + '.power'], i === 0 ? 'Receive/M0#0' : 'M' + i + '.power')
    }
    const stats = a.broadcastStats()
    assert.equal(stats.batch, 0)
    assert.equal(stats.scalar, 1)
    assert.deepEqual(stats.excluded, { reason: 'numeric', path: result.error.path })
    sameRun(a, b, -1)
  } finally {
    a.dispose()
    b.dispose()
  }
})

test('B2 · overflow diagnostics locate the exact nested addition after relinking', () => {
  const value = add(add(add(ref('power'), payload()), payload()), payload())
  const source = meters(32, set('power', value), (i) => entity('M' + i, component('power', 0)))
  const plan = compileGame(source, enabled)
  for (const [i, fraction] of [0.8, 0.6, 0.4].entries()) {
    const initial = { target: ref('M1', 'power'), value: Number.MAX_VALUE * fraction }
    const batched = plan.withInitial(initial).create()
    const scalar = compileGame(source).withInitial(initial).create()
    try {
      const delta = Number.MAX_VALUE / 4
      const result = batched.trySend('charge', delta)
      assert.deepEqual(result, scalar.trySend('charge', delta))
      assert.ok(!result.ok)
      assert.equal(result.error.code, 'math.nonFinite')
      assert.deepEqual(result.error.path.slice(6), ['value', ...Array(2 - i).fill('left')])
      assert.deepEqual(batched.broadcastStats().excluded, { reason: 'numeric', path: result.error.path })
      assert.deepEqual(batched.inspect(), scalar.inspect())
    } finally {
      batched.dispose()
      scalar.dispose()
    }
  }
})

test('B3 · linked dependencies and effects forbid a partial batch', () => {
  const sources: Game[] = [
    meters(32, set('power', add(ref('M0', 'power'), payload()))),
    meters(32, increment(ref('M0', 'power'), payload())),
    meters(32, set('power', divide(ref('power'), payload()))),
    meters(32, emit('voltage', ref('power'))),
    meters(32, boost('power', payload(), seconds(1))),
    meters(32, gain, (i) =>
      entity('M' + i, component('power', i), when(changed(ref('power')), emit('voltage', ref('power')))),
    ),
    meters(32, gain, (i) => entity('M' + i, component('power', i, { min: 0, max: 40 }))),
    meters(32, gain, (i) =>
      entity('M' + i, component('power', i), derive('twice', multiply(2, ref('M0', 'power')))),
    ),
    meters(32, gain, (i) => (i === 10 ? entity('M10', component('power', 10)) : meter(i))),
    game(
      Array.from({ length: 32 }, (_, i) => meter(i)),
      system('One', matching('power'), when(event('charge'), gain)),
      system('Two', matching('power'), when(event('charge'), gain)),
    ),
  ]
  for (const source of sources) {
    const plan = compileGame(source, enabled)
    const explanation = unwrap(plan.explain()).broadcasts![0]
    assert.equal(explanation.eligible, false)
    assert.ok(explanation.path.length)
    const a = plan.create(),
      b = compileGame(source).create()
    try {
      sameRun(a, b, 2)
      assert.equal(a.broadcastStats().last, 'scalar')
      assert.deepEqual(a.broadcastStats().excluded, {
        reason: explanation.reason,
        path: explanation.path,
      })
    } finally {
      a.dispose()
      b.dispose()
    }
  }
})

test('B3 · targeted, structured, recorded and observed delivery keeps scalar semantics', () => {
  const source = meters(32)
  const plan = compileGame(source, enabled)
  const run = plan.create()
  const traced = compileGame(source, { ...enabled, telemetry: { level: 'detail' } }).create()
  const fields = game(
    source.entities,
    system(
      'Read',
      matching('power'),
      when(event('charge', field('n', numberInput(0, 10))), increment('power', payload('n'))),
    ),
  )
  const structured = compileGame(fields, enabled).create()
  try {
    run.send('charge', 1, 'M1')
    assert.equal(run.broadcastStats().excluded?.reason, 'target')
    assert.equal(run.read(ref('M1', 'power')), 2)
    assert.equal(run.read(ref('M0', 'power')), 0)
    structured.send('charge', { n: 2 })
    assert.equal(structured.broadcastStats().excluded?.reason, 'target')
    traced.send('charge', 2)
    assert.equal(traced.broadcastStats().excluded?.reason, 'observer')
    const source = run.track({ power: ref('power') }, () => true)
    run.send('charge', 2)
    assert.equal(run.broadcastStats().excluded?.reason, 'observer')
    assert.equal(source.get('M1')?.power, 4)
    source.dispose()
    let received = 0
    const stop = run.subscribe(ref('M1', 'power'), (x) => (received = x))
    run.send('charge', 1)
    assert.equal(run.broadcastStats().last, 'scalar')
    assert.equal(received, 5)
    stop()
    run.send('charge', 1)
    assert.equal(run.broadcastStats().last, 'batch')
  } finally {
    run.dispose()
    traced.dispose()
    structured.dispose()
  }
})

test('B3 · a parallel effect failure retains branch order and earlier publication', () => {
  const pressure = ref('Airlock', 'pressure')
  const plan = compileGame(
    game(
      entity(
        'Airlock',
        component('pressure', 4),
        when(
          event('cycle'),
          sequence(
            emit('start'),
            parallel(
              set('pressure', 0),
              emit('vent'),
              reject('suit.missing'),
              after(seconds(1), emit('open')),
              emit('pump', divide(2, payload())),
            ),
            emit('finish'),
          ),
        ),
      ),
    ),
    enabled,
  )
  const outputs: string[] = []
  const sim = plan.create({ onEmit: (o) => outputs.push(o.name) })
  try {
    const r = sim.trySend('cycle', 0)
    assert.ok(!r.ok)
    assert.equal(r.error.code, 'parallel.failed')
    assert.deepEqual(
      parallelReport(r.error)!.branches.flatMap((b) => (b.status === 'failed' ? [b.error.code] : [])),
      ['suit.missing', 'math.divideByZero'],
    )
    assert.equal(sim.read(pressure), 4)
    assert.equal(sim.inspect().waiting, 0)
    sim.advanceTo(2)
    assert.deepEqual(outputs, ['start'])
    assert.equal(sim.broadcastStats().last, 'scalar')
  } finally {
    sim.dispose()
  }
})

test('B4 · renamed fields, left association and both product orders preserve scalar rounding', () => {
  for (const count of [1, 32, 33]) {
    let value: Expression = ref('level')
    for (let i = 0; i < count; i++) value = add(value, payload())
    const source = game(
      Array.from({ length: 32 }, (_, i) =>
        entity(
          'Gauge' + i,
          component('level', i + 0.04),
          derive('scaled', multiply(ref('level'), -0.75)),
        ),
      ),
      system('Heat', matching('level'), when(event('charge'), set('level', value))),
    )
    const a = compileGame(source, {
      optimizations: {
        batchBroadcast: true,
        foldConstants: false,
        prunePredicates: false,
        reuseOperands: true,
        fuseArithmetic: true,
      },
    }).create()
    const b = compileGame(source).create()
    try {
      for (const delta of [0.03, -0.003, 0]) sameRun(a, b, delta)
      assert.equal(a.broadcastStats().last, count <= 32 ? 'batch' : 'scalar')
      assert.equal(b.broadcastStats().excluded?.reason, 'disabled')
    } finally {
      a.dispose()
      b.dispose()
    }
  }
})

test('B4 · copies, edits, queued input and recycled slots never reuse a stale binding', () => {
  const compiler = createGameCompiler()
  const source = meters(32)
  compiler.compile(source)
  const compiled = compiler.compile(source, enabled)
  assert.equal(compiled.report.counts.reused, 0)
  const plan = compiled.plan
  const a = plan.create(),
    b = compileGame(source).create()
  const limited = plan.create({ broadcastBytes: 511 })
  try {
    sameRun(a, b, 1)
    limited.send('charge', 1)
    assert.equal(limited.broadcastStats().excluded?.reason, 'capacity')
    assert.equal(limited.broadcastStats().peakBytes, 0)
    assert.deepEqual(limited.snapshot(), a.snapshot())
    const snapshot = a.snapshot()
    const restored = restoreGame(snapshot, {}, enabled),
      sibling = plan.restore(snapshot)
    try {
      assert.equal(restored.broadcastStats().batch, 0)
      sameRun(restored, sibling, 2)
      assert.equal(restored.broadcastStats().batch, 1)
      assert.equal(a.read(ref('M0', 'power')), 1)
    } finally {
      restored.dispose()
      sibling.dispose()
    }
    const stale = a.handle('M0')
    const buffer = unwrap(a.eventBuffer())
    unwrap(buffer.push('charge', 2))
    for (const run of [a, b]) unwrap(run.edit(despawn('M0')))
    unwrap(buffer.drain())
    b.send('charge', 2)
    assert.equal(a.broadcastStats().excluded?.reason, 'revision')
    sameRun(a, b, 3)
    assert.equal(a.broadcastStats().excluded?.reason, 'size')
    for (const run of [a, b]) unwrap(run.edit(spawn(meter(0, 99))))
    const rejected = a.trySend('charge', 1, stale)
    assert.ok(!rejected.ok)
    assert.equal(rejected.error.code, 'ecs.stale')
    assert.equal(a.read(ref('M0', 'power')), 99)
    sameRun(a, b, 5)
    assert.equal(a.read(ref('M0', 'power')), 104)
    assert.equal(a.broadcastStats().last, 'batch')
    assert.equal(a.broadcastStats().batch, 2)
    assert.equal(compiler.compile(source).report.counts.reused, 0)
  } finally {
    a.dispose()
    b.dispose()
    limited.dispose()
  }
})

test('B4 · a recorded input keeps its sample boundary, a base-only route needs one column', () => {
  const plan = compileGame(
    meters(32, gain, (i) => entity('M' + i, component('power', i))),
    enabled,
  )
  const inputs = [cue(seconds(0.1), 'charge', 2), cue(seconds(0.1), 'charge', 3)]
  const a = plan.create({ inputs })
  const b = plan.create({ inputs })
  try {
    a.advanceTo(0.1)
    assert.equal(a.broadcastStats().batch, 2)
    assert.equal(a.broadcastStats().peakBytes, 32 * 8)
    const sample = b.inputSampler([ref('M0', 'power')])
    const result = sample(100000)
    assert.equal(result.samples.length, 2)
    assert.equal(b.broadcastStats().excluded?.reason, 'observer')
    assert.deepEqual(a.snapshot(), b.snapshot())
  } finally {
    a.dispose()
    b.dispose()
  }
})
