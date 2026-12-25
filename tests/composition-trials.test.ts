import test from 'node:test'
import assert from 'node:assert/strict'
import {
  P,
  atomic,
  boost,
  chance,
  component,
  compose,
  cue,
  emit,
  entity,
  event,
  game,
  increment,
  onError,
  payload,
  recover,
  ref,
  reject,
  replayFrames,
  rule,
  seconds,
  sequence,
  wait,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { declarationReader, declarationWriter } from '../packages/engine/src/authoring'
import {
  compileTrials,
  compileTrialsResult,
  trials,
  trial,
  seeds,
  trialsSchema,
} from '../packages/engine/src/trials'

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const stock = ref('Harbor', 'stock')
const ferry = game(
  entity(
    'Harbor',
    component('stock', 4),
    rule(
      'queue',
      when(event('closed'), atomic(sequence(increment('stock', -4), reject('dock.closed')))),
    ),
    rule(
      'unload',
      when(
        event('ship'),
        sequence(
          increment('stock', payload()),
          emit('box', ref('stock')),
          wait(seconds(0.25)),
          emit('receipt', payload()),
        ),
      ),
    ),
    rule('late', when(event('late'), recover(reject('crew.late'), onError('crew.late', emit('bell'))))),
    rule('swell', when(event('swell'), chance(P(0.5), boost('stock', 5, seconds(0.4))))),
  ),
)
const morning = {
  through: 1,
  step: 0.5,
  inputs: [
    cue(seconds(0), 'closed'),
    cue(seconds(0), 'ship', 3),
    cue(seconds(0.2), 'late'),
    cue(seconds(0.4), 'swell'),
  ],
}

test('Trials preserve sample boundaries, action order, numeric columns and both kinds of handling', () => {
  const shifts = seeds('morning', morning, 31, 7, 2, 5, 12)
  const day = trials(ferry, stock, shifts, trial('evening', { through: 0 }))
  const plan = compileTrials(day)
  const runs = value(plan.run())
  assert.deepEqual(
    runs.map((x) => x.id),
    ['morning-31', 'morning-7', 'morning-2', 'morning-5', 'morning-12', 'evening'],
  )
  assert.deepEqual(plan.run(), plan.run())
  assert.ok(Object.isFrozen(runs))
  let applied = 0
  for (const [i, row] of runs.entries()) {
    const report = value(row.result)
    const frames = [...replayFrames(ferry, day.runs[i].recording)]
    assert.deepEqual(
      report.ticks,
      frames.map((x) => x.tick),
    )
    assert.deepEqual(
      report.values['Harbor.stock'],
      frames.map((x) => x.state.values['Harbor.stock']),
    )
    assert.ok(Object.isFrozen(report.values['Harbor.stock']))
    assert.deepEqual(
      report.events.filter((x) => x.kind === 'output').map((x) => x.output),
      frames.flatMap((f) => f.outputs),
    )
    assert.deepEqual(
      report.events.filter((x) => x.kind === 'decision').map((x) => x.decision),
      frames.flatMap((f) => f.decisions),
    )
    assert.deepEqual(
      report.events.filter((x) => x.kind === 'effect').map((x) => x.effect),
      frames.flatMap((f) => f.effects),
    )
    assert.deepEqual(
      report.events.filter((x) => x.kind === 'error').map((x) => x.error),
      frames.flatMap((f) => f.diagnostics),
    )
    if (row.id === 'evening') {
      assert.deepEqual(report.values['Harbor.stock'], [4])
      assert.deepEqual(report.cursors, [0])
    } else {
      assert.deepEqual(report.ticks.slice(0, 5), [0, 0, 200000, 250000, 400000])
      assert.deepEqual(report.cursors.slice(0, 5), [1, 2, 3, 3, 4])
      assert.deepEqual(
        report.events.slice(0, 6).map((e) => [e.frame, e.kind]),
        [
          [0, 'error'],
          [1, 'output'],
          [2, 'output'],
          [2, 'error'],
          [3, 'output'],
          [4, 'decision'],
        ],
      )
      assert.deepEqual(
        report.events.filter((e) => e.kind === 'error').map((e) => [e.handling, e.error.code]),
        [
          ['unhandled', 'dock.closed'],
          ['handled', 'crew.late'],
        ],
      )
      assert.deepEqual(report.values['Harbor.stock'].slice(0, 4), [4, 7, 7, 7])
      assert.equal(report.values['Harbor.stock'].at(-1), 7)
      if (report.values['Harbor.stock'][4] === 12) applied++
    }
  }
  assert.ok(applied > 0 && applied < shifts.length)
  assert.deepEqual(JSON.parse(JSON.stringify(runs)), runs)
})

test('Trial groups can be reopened and extended in TypeScript, JSON or YAML, with no shared cursors or mutable configuration', () => {
  const a = trial('first', { through: 0.1, inputs: [cue(seconds(0), 'ship', 8)] })
  const b = trial('second', { through: 3 })
  const day = trials(trials(ferry, stock, a), b)
  assert.deepEqual(day, trials(ferry, compose(stock, a, b)))
  const plan = compileTrials(day)
  const doc = structuredClone(plan.ir)
  assert.deepEqual(trialsSchema.parse(doc), plan.ir)
  const parsed = compileTrials(doc)
  doc.runs[0].recording.inputs[0].value = 39
  assert.deepEqual(value(parsed.run()), value(plan.run()))
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(day))
    const fromText = declarationReader(compileTrials)[format](text)
    assert.deepEqual(fromText.ir, plan.ir)
    assert.deepEqual(value(fromText.run()), value(plan.run()))
  }
})

test('Static errors identify the game, requested references and original run index before starting work', () => {
  const good = trial('early', { through: 1 })
  const day = trials(ferry, stock, good)
  for (const [spec, code, path] of [
    [trials(day, good), 'trial.duplicate', ['runs', 1, 'id']],
    [trials(day, stock), 'trial.duplicateSignal', ['signals', 1]],
    [trials(day, ref('Ghost', 'stock')), 'trial.signal', ['signals', 1]],
    [
      trials(day, trial('unbound', { through: 1, inputs: [cue(seconds(1), 'sink')] })),
      'input.event',
      ['runs', 1, 'recording', 'inputs', 0],
    ],
    [
      { ...day, game: { ...ferry, entities: [...ferry.entities, ...ferry.entities] } },
      'composition.invalid',
      ['game', 'entities', 1, 'id'],
    ],
    [
      { ...day, runs: [{ ...good, recording: { through: 1, step: 0 } }] },
      'schema.invalid',
      ['runs', 0, 'recording', 'step'],
    ],
  ] as const) {
    const result = compileTrialsResult(spec)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path, path)
  }
})

test('An over-budget capture is a failure of its own trial and leaves the next execution reproducible', () => {
  const sample = compileTrials(
    trials(
      ferry,
      stock,
      trial('dense', { through: 0.1, step: 0.000001 }),
      trial('quiet', { through: 1 }),
    ),
  )
  const [dense, quiet] = value(sample.run())
  assert.ok(!dense.result.ok)
  assert.equal(dense.result.error.code, 'trial.captureLimit')
  assert.deepEqual(dense.result.error.path, ['runs', 0])
  assert.deepEqual(value(quiet.result).values['Harbor.stock'], [4, 4])
})
