import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { declarationSource } from '../packages/engine/src/authoring'
import {
  after,
  algebra,
  atomic,
  causeReportSchema,
  compileGame,
  component,
  derive,
  emit,
  entity,
  event,
  expandGame,
  frequency,
  game,
  increment,
  onError,
  primitive,
  publisher,
  recover,
  ref,
  reject,
  replaySchema,
  seconds,
  sequence,
  set,
  telemetryReportSchema,
  when,
  type Result,
  type TelemetryOptions,
  err,
  issue,
  type TraceEntry,
} from '../packages/engine/src/composition'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  inlet,
  remap,
  signal,
  signals,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized } from '../packages/engine/src/units'
import { gameFeatures } from '../works/library'

function get<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const doc = declarationSource(readFileSync('works/expedition.compose.yaml', 'utf8'), 'yaml')
const model = expandGame(gameFeatures, get(doc.read()), doc.trace)
const inputs = replaySchema.parse(JSON.parse(readFileSync('works/expedition.replay.json', 'utf8')))
const detail = { level: 'detail' } as const
const speed = ref('Scout', 'speed')
const run = (telemetry: TelemetryOptions) => {
  const sim = compileGame(model, { telemetry }).create({ inputs })
  sim.advanceTo(5.5)
  return sim
}

test('The actual 5.5-second speed change links to the 2.5-second shelter, its expiry and each sampled operand', () => {
  const sim = run(detail)
  const report = get(sim.explainCause(speed))
  assert.equal(report.coverage, 'recorded')
  assert.equal(report.omitted, 0)
  assert.equal(report.value, 3.2)
  assert.equal(report.tick, 5500000)
  assert.deepEqual(causeReportSchema.parse(JSON.parse(JSON.stringify(report))), report)
  const at = (tick: number) => report.entries.filter((e) => e.tick === tick)
  const data = at(5500000).map((e) => e.data)
  assert.ok(at(2500000).some((e) => e.data.kind === 'input' && e.data.event === 'shelter'))
  assert.ok(at(2500000).some((e) => e.data.kind === 'effect' && e.data.change.kind === 'apply'))
  assert.ok(
    data.some(
      (e) => e.kind === 'effect' && e.change.kind === 'expire' && e.change.rule === 'Scout#shelter',
    ),
  )
  assert.deepEqual(data.flatMap((e) => (e.kind === 'read' ? [[e.source, e.value]] : [])).slice(0, 4), [
    ['Scout.heat', 40],
    ['Scout.insulation', 0],
    ['Scout.pace', 4],
    ['Scout.warmth', 40],
  ])
  assert.deepEqual(
    data.filter((e) => e.kind === 'compute'),
    [
      { kind: 'compute', op: 'add', value: 40 },
      { kind: 'compute', op: 'multiply', right: 0.02, value: 0.8 },
      { kind: 'compute', op: 'min', left: 1, value: 0.8 },
      { kind: 'compute', op: 'multiply', value: 3.2 },
    ],
  )
  const last = at(5500000).find(
    (row) => row.data.kind === 'change' && row.data.target === 'Scout.speed',
  )!
  assert.deepEqual(last.data, { kind: 'change', target: 'Scout.speed', before: 4, after: 3.2 })
  assert.equal(last.state, 'committed')
  const locate = (seq: number) => report.entries.find((row) => row.seq === seq)!
  assert.ok(
    report.edges.some(
      (e) => e.kind === 'read' && locate(e.from).tick === 4000000 && locate(e.to).tick === 5500000,
    ),
  )
  assert.deepEqual(doc.diagnose(issue('analysis.location', { path: last.path }))[0].source, [
    'compose',
    0,
    'options',
  ])
  assert.ok(Object.isFrozen(last.data))
  const saved = sim.snapshot()
  assert.deepEqual(
    compileGame(model, { telemetry: detail }).restore(saved).telemetry().origin,
    'restore',
  )
  get(sim.rollback(saved))
  assert.equal(get(sim.explainCause(speed)).coverage, 'partial')
  assert.deepEqual(sim.telemetry().entries, [])
})

test('Summary, sampling and truncation report costs and loss without altering the replay', () => {
  const reference = run({})
  const full = run(detail).telemetry()
  assert.deepEqual(telemetryReportSchema.parse(JSON.parse(JSON.stringify(full))), full)
  assert.equal(reference.telemetry().entries.length, 0)
  assert.equal(get(reference.explainCause(speed)).coverage, 'disabled')
  for (const options of [
    { level: 'summary' },
    { ...detail, capacity: 8 },
    { ...detail, sampleEvery: 2, capacity: 11 },
  ] as const) {
    const sim = run(options)
    const report = sim.telemetry()
    assert.equal(report.metrics.attempted, full.metrics.attempted)
    assert.equal(report.metrics.omitted, full.metrics.attempted - report.entries.length)
    assert.equal(report.entries.length, options.level === 'summary' ? 0 : options.capacity)
    assert.equal(
      get(sim.explainCause(speed)).coverage,
      options.level === 'summary' ? 'summary' : 'partial',
    )
    assert.deepEqual(sim.snapshot(), reference.snapshot())
    sim.dispose()
  }
})
test('A failed atomic candidate is visible as discarded. A handler, wait and post-commit delivery remain separate', () => {
  const key = ref('Test', 'x')
  const source = game(
    entity(
      'Test',
      component('x', 1),
      when(
        event('fail'),
        recover(
          atomic(sequence(set('x', 99), emit('discard'), reject('test.no'))),
          onError('test.no', increment('x', 1)),
        ),
      ),
      when(event('later'), after(seconds(1), set('x', 3))),
      when(event('send'), emit('keep', ref('x'))),
    ),
  )
  const port = publisher({ stream: 'Meter', policy: { kind: 'idempotent', capacity: 1 } }, () =>
    err(issue('offline')),
  )
  const sim = compileGame(source, { telemetry: detail }).create({ publishers: [port] })
  sim.send('fail')
  assert.equal(sim.read(key), 2)
  const log = sim.telemetry()
  const speculative = (row: TraceEntry) => row.data.kind === 'change' && row.data.after === 99
  assert.ok(log.entries.some((row) => row.state === 'discarded' && speculative(row)))
  assert.ok(log.entries.some((row) => row.data.kind === 'failure' && row.data.code === 'test.no'))
  assert.ok(log.entries.some((row) => row.data.kind === 'recover'))
  assert.ok(!get(sim.explainCause(key)).entries.some(speculative))
  assert.deepEqual(port.pending(), [])
  sim.send('later')
  sim.advanceTo(1)
  const delayed = get(sim.explainCause(key))
  assert.ok(delayed.entries.some((row) => row.data.kind === 'input' && row.data.event === 'later'))
  assert.ok(delayed.edges.some((e) => e.kind === 'resume'))
  assert.equal(sim.trySend('send').ok, false)
  assert.equal(port.pending().length, 1)
  const end = sim.telemetry()
  assert.ok(
    end.entries.some((e) => e.data.kind === 'delivery' && e.data.failed === 1 && e.data.retryable === 1),
  )
  assert.ok(end.entries.every((e) => e.state !== 'candidate'))
  assert.equal(end.entries.length, log.entries.length + end.metrics.attempted - log.metrics.attempted)
})

test('A recorded primitive result and input are reused by queries. A signal transform maps back to the exact authored step', () => {
  let calls = 0
  const probe = primitive({
    id: 'lab.probe',
    version: 1,
    parameters: ['v'],
    options: z.null(),
    bind: () => (v) => {
      calls++
      return v
    },
  })
  const sim = compileGame(game(entity('A', component('v', 2), derive('w', probe(null, ref('v'))))), {
    algebra: algebra(probe),
    telemetry: detail,
  }).create()
  for (let i = 0; i < 2; i++) {
    const cause = get(sim.explainCause(ref('A', 'w')))
    assert.ok(cause.entries.some((e) => e.data.kind === 'compute' && e.data.op === 'lab.probe'))
  }
  assert.equal(calls, 1)
  const clock = cadence('physics', frequency(2))
  const target = ref('Drop', 'gravity')
  const audio = signal(ref('Band', 'level'), normalized(), 'audio')
  const range = accelerationRange(2, 20)
  const score = signals(
    'Link',
    game(entity('Band', component('level', 0.5)), entity('Drop', component('gravity', 2))),
    bind(inlet(target, range, clock), remap(atTick(clock, audio), normalized(), range)),
  )
  const signalPlan = compileSignals(score, { telemetry: detail })
  const playback = signalPlan.game.create()
  playback.advanceTo(0.5)
  const cause = get(playback.explainCause(target))
  const transfer = cause.entries.find(
    (row) => row.data.kind === 'compute' && row.data.op === 'math.remap',
  )!
  assert.deepEqual(transfer.data, { kind: 'compute', op: 'math.remap', args: [0.5], value: 11 })
  assert.deepEqual(signalPlan.sourcePath(transfer.path), ['bindings', 0, 'signal', 'steps', 1])
  const read = cause.entries.find((row) => row.data.kind === 'read' && row.path.includes('args'))!
  assert.deepEqual(signalPlan.sourcePath(read.path), ['bindings', 0, 'signal', 'source'])
})
