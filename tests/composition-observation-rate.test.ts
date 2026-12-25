import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  compileGame,
  component,
  cue,
  duration,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  ref,
  reject,
  seconds,
  verifyReplay,
  when,
  type Result,
  type Recording,
  type Sampling,
} from '../packages/engine/src/composition'
import { compileScenario } from '../packages/engine/src/scenario'
import { clock, instant } from '../packages/engine/src/chrono'
import {
  compileTrials,
  compileTrialsResult,
  executeTrials,
  trial,
  trials,
  until,
} from '../packages/engine/src/trials'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failed(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
const position = (i: number, count: number, span: number) =>
  Number((BigInt(i) * BigInt(span) * 2n + BigInt(count)) / (2n * BigInt(count)))
const measure = ref('Station', 'ticks')
const station = game(entity('Station', component('ticks', 0)))
const meter = game(
  entity(
    'Station',
    component('ticks', 0),
    when(frequency(60), increment('ticks', 1)),
    when(event('closed'), reject('port.closed')),
    when(event('ping'), emit('ok')),
  ),
)

test('The same frequency for a timer and a replay yields one boundary per beat including the last one', () => {
  const plan = compileGame(meter)
  const source: Recording = { through: 1, step: frequency(60) }
  const linked = value(plan.replay(source))
  assert.equal(linked.schedule.stepTicks, null)
  const frames = [...linked]
  assert.equal(frames.length, 61)
  for (const [i, frame] of frames.entries()) {
    assert.equal(frame.tick, position(i, 60, 1000000))
    assert.equal(frame.state.values['Station.ticks'], i)
  }
  assert.equal(value(verifyReplay(meter, source)).frames, 61)
  const legacy = value(plan.replay({ through: 1, step: 1 / 60 }))
  assert.equal(legacy.schedule.stepTicks, 16667)
  assert.equal([...legacy].length, 119)
})

test('Sampling is independent of the game. Merge explicit and rounded instants once without losing a clipped end', () => {
  const plan = compileGame(station)
  for (const [count, span, through] of [
    [60, 1000000, 2352000],
    [60000, 1001000000, 10000000],
    [2, 5001, 39007],
    [5, 5013, 12345],
    [1000, 1000000, 1300000],
    [1, 86400000000, 86400000000],
    [3, 4000, 0],
    [97, 97001, 97000],
  ]) {
    const step = frequency(count, seconds(span / 1e6))
    const samples = [through / 1e6, 0, 0.0025, 0.0025003, 0.000001, 1, 2, through / 1e6]
    const spec: Sampling = { through: through / 1e6, step, samples }
    const linked = value(plan.replay(spec))
    const wanted = new Set([
      0,
      through,
      ...samples.map((s) => Math.round(s * 1e6)).filter((n) => n <= through),
    ])
    for (let i = 1; position(i, count, span) <= through; i++) wanted.add(position(i, count, span))
    const expected = [...wanted].sort((a, b) => a - b)
    const alternate = value(plan.withInputs()).replay(parse(stringify(spec)))
    const a = linked.frames(),
      b = linked.frames()
    step.count = 1
    assert.ok(Object.isFrozen(linked.ir.step))
    assert.equal(a.next().value!.tick, 0)
    assert.deepEqual(
      [...b].map((row) => row.tick),
      expected,
    )
    assert.deepEqual(
      [...a].map((row) => row.tick),
      expected.slice(1),
    )
    assert.deepEqual(
      [...value(alternate)].map((row) => row.tick),
      expected,
    )
  }
})

test('A scenario interrupted on an exact beat still reports the next command at the same instant', () => {
  const inputs = [cue(seconds(0.05), 'closed'), cue(seconds(0.05), 'ping')]
  const spec = { through: 0.05, step: frequency(60), samples: [0.05, 0.05, 0.033333] }
  const scenario = compileScenario({
    kind: 'scenario',
    version: 1,
    game: meter,
    clock: clock(instant('2026-12-20T00:00:00Z')),
    inputs,
  })
  const trace = [...value(scenario.replay(spec))]
  assert.deepEqual(
    trace.map((row) => row.tick),
    [0, 16667, 33333, 50000, 50000],
  )
  assert.equal(trace[3].error?.code, 'port.closed')
  assert.deepEqual(
    trace[4].outputs.map((x) => x.name),
    ['ok'],
  )
  assert.equal(trace[4].state.values['Station.ticks'], 3)
  assert.deepEqual(trace, [...value(compileGame(meter).replay({ ...spec, inputs }))])
})

test('Invalid sample rates retain field paths when nested under a named trial', () => {
  const plan = compileGame(station)
  for (const [step, code, path] of [
    [frequency(1001), 'schedule.frequency', 'count'],
    [frequency(1, seconds(0.0100005)), 'schedule.window', 'window'],
    [frequency(0), 'schema.invalid', 'count'],
    [frequency(1.5), 'schema.invalid', 'count'],
    [frequency(1, seconds(0)), 'schema.invalid', 'window'],
  ] as const) {
    const recording = { through: 0.5, step }
    assert.deepEqual(failed(plan.replay(recording), code).path, ['step', path])
    const manifest = trials(station, measure, trial('check', { through: 0.5 }))
    const result = compileTrialsResult({ ...manifest, runs: [{ ...manifest.runs[0], recording }] })
    assert.deepEqual(failed(result, code).path, ['runs', 0, 'recording', 'step', path])
  }
  if (false) {
    // @ts-expect-error Event triggers cannot choose the sample rate.
    value(plan.withInputs()).replay({ through: 1, step: event('sample') })
  }
})

test('Trial workers have to return the mandatory nonuniform instants. Timers are not needed to catch a missing observation', async () => {
  const source = trials(
    station,
    measure,
    trial('stat', { through: 2, step: frequency(60000, duration('1001s')) }),
  )
  const clipped = until(seconds(0.051))(source)
  const plan = compileTrials(clipped)
  const report = value(plan.run())
  const trace = value(report[0].result)
  assert.deepEqual(trace.ticks, [0, 16683, 33367, 50050, 51000])
  assert.deepEqual(
    value(await plan.dispatch({ size: 1, run: async (part) => executeTrials(part) })),
    report,
  )
  for (const offset of [-1, 1]) {
    const rejected = await plan.dispatch({
      size: 1,
      run: async (part) => {
        const output = structuredClone(executeTrials(part))
        value(value(output)[0].result).ticks[2] += offset
        return output
      },
    })
    assert.deepEqual(failed(rejected, 'trial.response').path, ['runs', 0])
  }
})
