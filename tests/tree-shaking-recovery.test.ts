import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as bundle from 'everlight-engine/bundle'
import * as game from 'everlight-engine/bundle/game'
import * as calculation from 'everlight-engine/bundle/operation'
import * as composition from 'everlight-engine/composition'
import * as operation from 'everlight-engine/operation'
import * as result from 'everlight-engine/result'
import * as tasks from 'everlight-engine/tasks'

function read<T>(value: result.Result<T>) {
  if (!value.ok) throw new result.EngineFault(value.error)
  return value.value
}
function problem(value: result.Result<unknown>) {
  assert.ok(!value.ok)
  return value.error
}

const modes = ['selected', 'full'] as const
type Mode = (typeof modes)[number]
const part = 'dispatch'
const module = './tree-shaking-recovery.test.ts'
export const inputs = { n: z.number() }
const { n } = operation.inputs(inputs)
const schema = { inputs, from: { module, name: 'inputs', revision: 'number-v1' } }

function linkOperation(source: operation.Declaration, mode: Mode) {
  const target = bundle.target({ mode, platform: 'node', strict: true })
  const plan = read(bundle.plan(read(bundle.operation(part, source, schema)), target))
  return read(calculation.linkOperation(source, { inputs }, read(bundle.defaults(plan, part))))
}

test('T06 | A skipped branch is validated at compile time and evaluated only on demand', () => {
  const six = operation.math.multiply(2, 3)
  const distance = operation.vector.length(operation.vector.vec2(4, n))
  const constant = operation.logic.choose(true, six, distance)
  const branch = operation.logic.choose(operation.compare.above(n, 0), six, distance)
  const wave = operation.math.sin(n)
  const incompatible = operation.logic.choose(true, six, { ...wave, version: 2 } as typeof wave)
  const error = problem(operation.compile(incompatible, { inputs }))
  assert.deepEqual([error.phase, error.code, error.path], ['compile', 'operation.version', ['args', 2]])
  assert.deepEqual(problem(bundle.operation(part, incompatible, schema)), error)
  for (const source of [constant, branch]) {
    const original = read(operation.compile(source, { inputs }))
    for (const mode of modes) {
      const plan = linkOperation(source, mode)
      for (const x of [3, -3]) {
        const context = { inputs: { n: x } }
        const expected = operation.execute(original, context)
        assert.equal(read(expected), source === constant || x > 0 ? 6 : 5)
        assert.deepEqual(calculation.execute(plan, context), expected)
      }
    }
  }
})

test('T06 | Division errors retain the authored path through saved and nested inputs', () => {
  const divide = operation.math.divide(1, n)
  for (const expression of [divide, operation.math.add(2, divide)]) {
    const saved = read(operation.compile(expression, { inputs })).document
    for (const source of [expression, saved]) {
      const context = { inputs: { n: 0 } }
      const original = read(operation.compile(source, { inputs }))
      const expected = problem(operation.execute(original, context))
      const prefix = source === saved ? ['value'] : []
      const path = expression === divide ? prefix : [...prefix, 'args', 1]
      assert.deepEqual(
        [expected.phase, expected.code, expected.path],
        ['runtime', 'operation.failed', path],
      )
      for (const mode of modes) {
        const plan = linkOperation(source, mode)
        assert.deepEqual(problem(calculation.execute(plan, context)), expected)
        assert.deepEqual(
          calculation.execute(plan, { inputs: { n: 2 } }),
          operation.execute(original, { inputs: { n: 2 } }),
        )
      }
    }
  }
})

function linkGame(
  source: composition.Game,
  mode: Mode,
  options: bundle.GameSource = {},
  editable = false,
) {
  const captured = read(bundle.game(part, source, options))
  const target = bundle.target({
    mode,
    platform: 'node',
    strict: true,
    interface: editable ? 'public' : 'sealed',
    events: source.entities.flatMap(({ rules }) =>
      rules.flatMap(({ trigger }) => (trigger.kind === 'event' ? [{ part, name: trigger.name }] : [])),
    ),
    observations: (['read', 'subscribe', 'snapshot', 'restore', 'effect'] as const).map((kind) => ({
      part,
      kind,
      subject: '*',
      clock: 'tick',
    })),
  })
  const plan = read(bundle.plan(captured, target))
  return { plan, linked: read(game.linkGame(source, options, read(bundle.defaults(plan, part)))) }
}

const stock = composition.ref('Warehouse', 'stock')
const warehouse = composition.game(
  composition.entity(
    'Warehouse',
    composition.component('stock', 9),
    composition.when(
      composition.event('buy'),
      composition.recover(
        composition.atomic(
          composition.sequence(
            composition.increment('stock', -1),
            composition.emit('reserved'),
            composition.set('stock', composition.divide(12, composition.payload())),
          ),
        ),
        composition.onError(
          'math.divideByZero',
          composition.emit('refund', composition.squareRoot(stock)),
        ),
      ),
    ),
    composition.when(
      composition.event('deliver'),
      composition.sequence(
        composition.recover(
          composition.parallel(
            composition.after(composition.milliseconds(10), composition.fail('road.closed')),
            composition.after(composition.milliseconds(10), composition.reject('cargo.full')),
            composition.after(composition.milliseconds(20), composition.emit('cancelled')),
          ),
          composition.onError(
            'parallel.failed',
            composition.after(
              composition.milliseconds(5),
              composition.emit('reroute', composition.payload()),
            ),
          ),
        ),
        composition.emit('release', stock),
      ),
    ),
    composition.when(
      composition.event('draw'),
      composition.withValue(
        'lot',
        composition.randomInteger(1, 100),
        composition.emit('lot', composition.local('lot')),
      ),
    ),
    composition.when(
      composition.event('repair'),
      composition.recover(
        composition.reject('road.closed'),
        composition.onError(
          'road.closed',
          composition.after(composition.milliseconds(2), composition.fail('repair.failed')),
        ),
      ),
    ),
  ),
)

type Step =
  | ['output', composition.Output]
  | ['issue', result.EngineIssue, composition.ErrorHandling]
  | ['decision' | 'effect' | 'change', unknown]

function replay(plan: composition.GamePlan) {
  const trace: Step[] = []
  const changes: number[] = []
  const observers = (log: Step[]): composition.Observers => ({
    onEmit: (output) => log.push(['output', output]),
    onError: (issue, handling) => log.push(['issue', issue, handling]),
    onDecision: (decision) => log.push(['decision', decision]),
    onEffect: (effect) => log.push(['effect', effect]),
    onChange: (event) => log.push(['change', event]),
  })
  const run = plan.create({ seed: 98765, ...observers(trace) })
  const other = plan.create({ seed: 98765 })
  const before = other.snapshot()
  const stop = run.subscribe(stock, (value) => changes.push(value))
  try {
    assert.deepEqual(
      run.send('buy', 0).map((o) => [o.name, o.value]),
      [['refund', 3]],
    )
    assert.deepEqual(changes, [])
    assert.equal(run.read(stock), 9)
    run.send('draw')
    run.send('deliver', 8)
    run.advanceToTick(4000)
    const saved = run.snapshot()
    assert.equal(saved.flow.waits.length, 3)
    assert.ok(saved.streams.length)
    const resumeLog: Step[] = []
    const resumed = plan.restore(JSON.parse(JSON.stringify(saved)), observers(resumeLog))
    const boundary = trace.length
    try {
      const checkpoints = []
      for (const tick of [9000, 10000, 14000, 15000, 20000, 100000]) {
        resumed.advanceToTick(tick)
        run.advanceToTick(tick)
        assert.deepEqual(resumed.snapshot(), run.snapshot())
        assert.deepEqual(resumeLog, trace.slice(boundary))
        checkpoints.push(run.snapshot())
      }
      const next = run.send('draw')
      assert.deepEqual(resumed.send('draw'), next)
      assert.equal(next.length, 1)
      assert.equal(next[0].name, 'lot')
      assert.deepEqual(resumed.snapshot(), run.snapshot())
      assert.deepEqual(resumeLog, trace.slice(boundary))
      assert.equal(run.inspect().waiting, 0)
      assert.deepEqual(changes, [])
      assert.deepEqual(other.snapshot(), before)
      return { trace, saved, checkpoints, next }
    } finally {
      resumed.dispose()
    }
  } finally {
    stop()
    run.dispose()
    other.dispose()
  }
}

test('T06 | Rollback suppresses writes and emissions, recovery cancels siblings and restores the same next draw', () => {
  const expected = replay(composition.compileGame(warehouse))
  // Independent P0 run. A future branch must never publish "cancelled",
  // and the failed transaction must not consume a draw or publish "reserved".
  assert.deepEqual(
    expected.trace.map(([kind, value]) => {
      if (kind === 'output') return [kind, value.name, value.time, value.value]
      if (kind === 'issue') return [kind, value.code]
      return kind
    }),
    [
      ['output', 'refund', 0, 3],
      ['issue', 'math.divideByZero'],
      ['output', 'lot', 0, 6],
      ['issue', 'parallel.failed'],
      ['output', 'reroute', 0.015, 8],
      ['output', 'release', 0.015, 9],
      ['output', 'lot', 0.1, 10],
    ],
  )
  assert.deepEqual(
    [expected.saved, ...expected.checkpoints].map((s) => s.flow.waits.length),
    [3, 3, 1, 1, 0, 0, 0],
  )
  for (const mode of modes) {
    const { linked, plan } = linkGame(warehouse, mode)
    if (mode === 'selected')
      assert.deepEqual(
        plan.providers.map(({ id }) => id),
        ['math.sqrt'],
      )
    assert.deepEqual(replay(linked), expected)
  }
})

async function delayedFault(plan: composition.GamePlan) {
  const log: string[] = []
  const resource = tasks.using(
    () => plan.create({ onEmit: (o) => log.push(o.name) }),
    (run) => {
      run.send('repair')
      run.advanceToTick(1000)
      const restored = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
      try {
        const failure = run.tryAdvanceToTick(3000)
        assert.deepEqual(restored.tryAdvanceToTick(3000), failure)
        const issue = problem(failure)
        assert.deepEqual(
          [issue.code, issue.cause?.code, run.tick],
          ['repair.failed', 'road.closed', 2000],
        )
        log.push(issue.code)
        return failure
      } finally {
        restored.dispose()
        log.push('restore.dispose')
      }
    },
    (run) => {
      run.dispose()
      log.push('session.dispose')
    },
  )
  const outcome = await tasks.runTask(tasks.task('dispatch.repair'), {
    mode: 'read',
    run: tasks.finalize(resource, () => {
      log.push('finish')
    }),
  })
  assert.deepEqual(log, ['repair.failed', 'restore.dispose', 'session.dispose', 'finish'])
  return { log, issue: problem(outcome) }
}

test('T06 | A suspended handler retains its original failure and releases both sessions in order', async () => {
  const original = await delayedFault(composition.compileGame(warehouse))
  for (const mode of modes)
    assert.deepEqual(await delayedFault(linkGame(warehouse, mode).linked), original)
})

function rate(factor: number) {
  return composition.primitive({
    id: 'probe.extra',
    version: 1,
    parameters: ['x'],
    options: z.null(),
    bind: () => (x) => factor * x,
  })
}
const extra = rate(2)
export const twice = composition.algebra(extra)
export const triple = composition.algebra(rate(3))
const source = (algebra: composition.Algebra): bundle.GameSource => ({
  algebra,
  bindings: { algebra: { module, name: algebra === twice ? 'twice' : 'triple' } },
})

test('T10 | Equal operation IDs rebind when their actual implementations change, without mutating previous runs', (t) => {
  const ir = composition.game(
    composition.entity(
      'Counter',
      composition.when(
        composition.event('go'),
        composition.emit('sample', extra(null, composition.payload())),
      ),
    ),
  )
  const compiler = composition.createGameCompiler()
  const compile = (options: bundle.GameSource) => {
    const { plan, linked } = linkGame(ir, 'selected', options)
    const original = compiler.compile(ir, options)
    const runs = [original.plan, linked, linkGame(ir, 'full', options).linked].map((p) => p.create())
    t.after(() => runs.forEach((run) => run.dispose()))
    return {
      plan,
      reason: original.report.compiled[0]?.reason,
      read: () => runs.map((run) => run.send('go', 4)[0].value),
    }
  }
  const a = compile(source(twice))
  const same = compile(source(twice))
  const b = compile(source(triple))
  const restored = compile(source(twice))
  assert.deepEqual(
    [a.reason, same.reason, b.reason, restored.reason],
    ['new', 'host', 'registry', 'registry'],
  )
  assert.deepEqual(same.plan.report, a.plan.report)
  assert.deepEqual(same.read(), [8, 8, 8])
  assert.notEqual(a.plan.fingerprint, b.plan.fingerprint)
  assert.deepEqual(restored.plan.report, a.plan.report)
  assert.deepEqual(
    [a.read(), b.read(), restored.read()],
    [
      [8, 8, 8],
      [12, 12, 12],
      [8, 8, 8],
    ],
  )
  const first = bundle.game(part, ir, source(twice))
  const conflicting = bundle.game(part, ir, { ...source(twice), algebra: triple })
  assert.equal(problem(bundle.combine(first, conflicting)).code, 'bundle.conflict')
})

test('T10 | Public games retain late observation and relink initially empty dynamic rules on spawn', () => {
  const ir = composition.game(
    composition.entity('Seed'),
    composition.dynamic(
      composition.system(
        'Future',
        composition.matching('weight'),
        composition.when(
          composition.event('run'),
          composition.emit('output', extra(null, composition.ref('weight'))),
        ),
      ),
    ),
  )
  for (const options of [source(twice), {}]) {
    const original = composition.compileGame(ir, options)
    for (const plan of [original, ...modes.map((mode) => linkGame(ir, mode, options, true).linked)]) {
      assert.deepEqual([plan.graph.rules.length, plan.graph.operations.length], [0, 0])
      const run = plan.create()
      try {
        const before = run.snapshot()
        const edit = run.edit(
          composition.spawn(composition.entity('Box', composition.component('weight', 4))),
        )
        if ('algebra' in options) {
          read(edit)
          assert.equal(run.graph.operations.length, 1)
          assert.deepEqual(
            run.send('run').map((out) => out.value),
            [8],
          )
        } else {
          assert.equal(problem(edit).code, 'operation.missing')
          assert.deepEqual(run.snapshot(), before)
        }
      } finally {
        run.dispose()
      }
    }
  }
  const model = composition.game(composition.entity('Box', composition.component('weight', 4)))
  for (const mode of modes) {
    const { linked, plan } = linkGame(model, mode, source(twice), true)
    assert.ok(plan.variants[0].choices[0].full)
    assert.equal(linked.graph.operations.length, 0)
    const formula = read(linked.formula('Box', extra(null, composition.ref('weight'))))
    assert.deepEqual(formula.reads, ['Box.weight'])
    const reader = linked.create()
    try {
      assert.equal(read(formula.evaluate(reader)), 8)
    } finally {
      reader.dispose()
    }
  }
})
