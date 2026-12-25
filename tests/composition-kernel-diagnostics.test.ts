import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  above,
  add,
  algebra,
  compileGameResult,
  component,
  derive,
  divide,
  emit,
  entity,
  err,
  event,
  frequency,
  game,
  increment,
  issue,
  multiply,
  parallel,
  payload,
  primitive,
  publisher,
  ref,
  reject,
  sequence,
  set,
  when,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import {
  atTick,
  bind,
  cadence,
  compileSignalsResult,
  inlet,
  remap,
  signal,
  signals,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized } from '../packages/engine/src/units'

function get<T>(out: Result<T>) {
  if (!out.ok) assert.fail(JSON.stringify(out.error))
  return out.value
}
function failed(out: Result<unknown>): EngineIssue {
  if (out.ok) assert.fail('Expected diagnostic')
  return out.error
}
const exercise = primitive({
  id: 'instruments.adjust',
  version: 2,
  parameters: ['x'],
  options: z.null(),
  bind: () => (x) => x,
})
const operations = algebra(exercise)
const call = exercise(null, 1)
const gauge = game(entity('Gauge', component('raw', 0), component('gravity', 2)))
const clock = cadence('physics', frequency(4))
const wiring = signals(
  'Mapping',
  gauge,
  bind(
    inlet(ref('Gauge', 'gravity'), accelerationRange(0, 20), clock),
    remap(
      atTick(clock, signal(ref('Gauge', 'raw'), normalized(), 'audio')),
      normalized(),
      accelerationRange(2, 20),
    ),
  ),
)
const pack = component('Pack', {
  type: 'struct',
  fields: { capacity: { type: 'number', default: 2 } },
  constraints: [above(ref('Pack', ['capacity']), 0)],
})
const machine = game(
  entity(
    'Gauge',
    component('x', 2),
    pack,
    when(event('ratio'), set('x', divide(add(multiply(payload(), 2), 1), payload()))),
    when(event('both'), parallel(reject('lamp.dead'), emit('failed', divide(1, payload())))),
    when(event('break'), increment(ref('Pack', ['capacity']), -3)),
    when(event('send'), sequence(increment('x', 1), emit('lamp'))),
    when(event('repeat'), emit('lamp'), emit('lamp')),
  ),
)
const base = ['entities', 0, 'components', 0, 'value']
const body = (i: number) => ['entities', 0, 'rules', i, 'effects', 0]
const binding = ['bindings', 0]
const options = (enabled: boolean) => ({
  optimizations: {
    foldConstants: enabled,
    prunePredicates: enabled,
    reuseOperands: enabled,
    fuseArithmetic: enabled,
  },
  telemetry: { level: 'detail' as const },
})
for (const format of ['json', 'yaml'] as const) {
  const load = (value: unknown) => {
    const text = get(declarationWriter(format)(value))
    const file = 'weather.' + format
    const source = declarationSource(text, format, file)
    const data = get(source.read())
    function verify(error: EngineIssue, code: string, path: SourcePath, token: string, index = 0) {
      const record = source.diagnose(error)[index]
      assert.equal(record.code, code)
      assert.equal(record.file, file)
      assert.equal(record.match, 'exact')
      assert.deepEqual(record.source, path)
      assert.deepEqual(record.path, path)
      const excerpt = text.slice(record.start.offset, record.end.offset)
      assert.ok(excerpt.includes(token), JSON.stringify({ excerpt, token }))
      assert.equal(record.start.line, text.slice(0, record.start.offset).split('\n').length)
      assert.deepEqual(get(source.span(path)).start, record.start)
    }
    return { data, verify }
  }
  test(format + ' · type checking and linking identify the exact authoring field', () => {
    for (const enabled of [false, true]) {
      const missing = load(game(entity('Gauge', derive('v', ref('lost')))))
      missing.verify(
        failed(compileGameResult(missing.data, options(enabled))),
        'composition.invalid',
        [...base, 'component'],
        'lost',
      )
      const external = load(game(entity('Gauge', derive('v', call))))
      external.verify(
        failed(compileGameResult(external.data, options(enabled))),
        'operation.missing',
        base,
        'instruments.adjust',
      )
      const stale = load(game(entity('Gauge', derive('v', { ...call, version: 3 }))))
      stale.verify(
        failed(compileGameResult(stale.data, { ...options(enabled), algebra: operations })),
        'operation.version',
        [...base, 'version'],
        '3',
      )
      function broken(change: (link: any) => void, code: string, at: SourcePath, token: string) {
        const copy = structuredClone(wiring)
        change(copy.bindings[0])
        const doc = load(copy)
        doc.verify(
          failed(compileSignalsResult(doc.data, options(enabled))),
          code,
          [...binding, ...at],
          token,
        )
      }
      broken((link) => link.signal.steps.shift(), 'signal.clock', ['target', 'clock'], 'physics')
      broken((link) => (link.target.space = 'local'), 'signal.space', ['target', 'space'], 'local')
      broken((link) => (link.target.range.unit = 'm'), 'unit.mismatch', ['target', 'range', 'unit'], 'm')
    }
  })
  test(
    format +
      ' · runtime failures, rejected writes, sibling causes and confirmed deliveries have distinct locations',
    () => {
      const { data, verify } = load(machine)
      for (const enabled of [false, true]) {
        const service = publisher({ stream: 'Screen', policy: { kind: 'once' } }, () =>
          err(issue('display.unavailable')),
        )
        const sim = get(compileGameResult(data, options(enabled))).create({ publishers: [service] })
        const before = sim.snapshot()
        verify(failed(sim.trySend('ratio', 0)), 'math.divideByZero', [...body(0), 'value'], 'divide')
        const both = failed(sim.trySend('both', 0))
        verify(both, 'parallel.failed', body(1), 'parallel')
        verify(both, 'lamp.dead', [...body(1), 'effects', 0], 'lamp.dead', 1)
        verify(both, 'math.divideByZero', [...body(1), 'effects', 1, 'value'], 'divide', 2)
        const constraint = failed(sim.trySend('break'))
        verify(constraint, 'component.constraint', ['types', 'Pack', 'constraints', 0], 'above')
        assert.equal(constraint.context.committed, false)
        assert.deepEqual(sim.snapshot(), before)
        const problem = failed(sim.trySend('send'))
        const path = [...body(3), 'effects', 1]
        verify(problem, 'delivery.failed', path, 'lamp')
        assert.equal(problem.context.committed, true)
        assert.equal(problem.cause?.cause?.code, 'display.unavailable')
        assert.equal(sim.read(ref('Gauge', 'x')), 3)
        const record = sim.telemetry()
        assert.ok(record.entries.some((e) => e.data.kind === 'change' && e.state === 'discarded'))
        assert.ok(
          record.entries.some(
            (e) => e.data.kind === 'delivery' && e.data.failed === 1 && e.state === 'observed',
          ),
        )
        assert.deepEqual(record.entries.at(-1)?.path, path)
        const repeated = failed(sim.trySend('repeat'))
        assert.equal(repeated.context.count, 2)
        verify(repeated, 'delivery.failed', ['entities', 0, 'rules', 4], 'repeat')
        sim.dispose()
      }
    },
  )
}
