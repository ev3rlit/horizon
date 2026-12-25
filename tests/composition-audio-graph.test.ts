import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import { milliseconds, seconds } from '../packages/engine/src/chrono'
import { err, issue, ok, type Result, type SourcePath } from '../packages/engine/src/composition'
import { quantity, range, normalized, sum } from '../packages/engine/src/units'
import {
  audioGraph,
  audioGraphResult,
  bus,
  speaker,
  sampleSource,
  looping,
  mix,
  gain,
  lowpass,
  pan,
  control,
  replaceBus,
  removeBus,
  compileAudioGraph,
  compileAudioGraphResult,
  inspectAudioGraph,
  type AudioPart,
} from '../packages/engine/src/audio'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function failure(result: Result<unknown>, code: string, path: SourcePath) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  assert.deepEqual(result.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  return result.error
}
const wind = bus(
  'air',
  looping('wind'),
  lowpass(control('high', range('Hz', 100, 11300), milliseconds(210)), -3),
  pan(0),
  gain(control('wind', normalized(), milliseconds(190))),
)
const water = bus(
  'brook',
  looping('water'),
  lowpass(control('cutoff', range('Hz', 100, 9500), milliseconds(250)), -3),
  pan(control('side', range('ratio', -1, 1), milliseconds(120))),
  gain(control('river', normalized(), milliseconds(210))),
)
const out = (...names: string[]) =>
  speaker('master', mix(...names), 0.84, milliseconds(600), milliseconds(110))
const dry = audioGraph('Meadow', out('air'), wind)
const wet = audioGraph('Rapids', dry, water, replaceBus(out('air', 'brook')))
const levels = { wind: 0.4, high: 4000, river: 0.7, cutoff: 2150, side: -0.33 }

for (const format of ['json', 'yaml'] as const) {
  test(
    format +
      ' · replace the dry mix with a second bank and resolve effective signals before opening devices',
    () => {
      const text = value(declarationWriter(format)(wet))
      const plan = compileAudioGraph(value(declarationSource(text, format, 'river.' + format).read()))
      assert.deepEqual(plan.ir, wet)
      assert.deepEqual(plan.assets, ['wind', 'water'])
      assert.deepEqual(
        plan.buses.map((b) => b.id),
        ['air', 'brook'],
      )
      assert.deepEqual(plan.output.inputs, [0, 1])
      assert.deepEqual(plan.output.source, ['parts', 2, 'bus'])
      assert.deepEqual(plan.steps.at(-1)?.previous, ['parts', 0, 'parts', 0])
      assert.deepEqual(
        plan.controls.map((c) => c.id),
        ['high', 'wind', 'cutoff', 'side', 'river'],
      )
      assert.deepEqual(value(plan.sample(levels)), [4000, 0.4, 2150, -0.33, 0.7])
      assert.deepEqual(plan.buses[0].stages[0], {
        kind: 'lowpass',
        value: { slot: 0, tau: 0.21 },
        resonanceDb: -3,
      })
      assert.deepEqual(plan.buses[0].stages[1], { kind: 'pan', value: 0 })
      const info = inspectAudioGraph(plan)
      assert.deepEqual(JSON.parse(JSON.stringify(info)), info)
      assert.deepEqual(info, inspectAudioGraph(compileAudioGraph(wet)))
      assert.ok(Object.isFrozen(plan.buses[0].stages[0]))
      assert.equal(Object.isFrozen(wind), false)
      const after = compileAudioGraph(
        audioGraph('DryAgain', wet, removeBus('brook'), replaceBus(out('air'))),
      )
      assert.deepEqual(after.assets, ['wind'])
      assert.deepEqual(
        after.buses.map((b) => b.id),
        ['air'],
      )
      assert.deepEqual(value(after.sample({ wind: 0.42, high: 3800 })), [3800, 0.42])
    },
  )
}

test('fan out, merge and constant-fold while loading each referenced asset only once', () => {
  const one = sampleSource('wind')
  const tree = audioGraph(
    'Fan',
    out('valley', 'close'),
    bus('close', mix('filter'), gain(0.5)),
    bus('valley', mix('filter', 'field'), pan(-0.5)),
    bus('filter', mix('field'), lowpass(sum(quantity('Hz', 800), quantity('Hz', 1200)))),
    bus('ignored', looping('unused'), gain(control('quiet', normalized()))),
    bus('field', one),
  )
  const plan = compileAudioGraph(tree)
  assert.deepEqual(
    plan.buses.map((b) => b.id),
    ['field', 'filter', 'close', 'valley'],
  )
  assert.deepEqual(plan.buses[1].stages, [{ kind: 'lowpass', value: 2000, resonanceDb: 0 }])
  assert.deepEqual(plan.buses[3].input, { kind: 'mix', inputs: [1, 0] })
  assert.deepEqual(plan.assets, ['wind'])
  assert.deepEqual(plan.unused, ['ignored'])
  assert.deepEqual(value(plan.sample({})), [])
  const second = compileAudioGraph(
    audioGraph('Double', out('one', 'two'), bus('one', one), bus('two', looping('wind'))),
  )
  assert.deepEqual(second.assets, ['wind'])
  assert.deepEqual(
    second.buses.map((b) => b.input),
    [
      { kind: 'sampleSource', asset: 'wind', loop: false },
      { kind: 'sampleSource', asset: 'wind', loop: true },
    ],
  )
})

test('validate references after all edits, reject cycles and keep their original edge in the error', () => {
  const failed = (...parts: AudioPart[]) => compileAudioGraphResult(audioGraph('Failed', ...parts))
  failure(failed(wind), 'audio.output', ['parts'])
  failure(failed(dry, speaker('other', mix('air'))), 'audio.output', ['parts', 1, 'id'])
  failure(failed(dry, wind), 'audio.duplicate', ['parts', 1, 'id'])
  failure(failed(dry, removeBus('unknown')), 'audio.unknown', ['parts', 1, 'id'])
  failure(failed(dry, removeBus('air')), 'audio.input', ['parts', 0, 'parts', 0, 'input', 'inputs', 0])
  failure(failed(wind, out('air', 'air')), 'audio.repeat', ['parts', 1, 'input', 'inputs', 1])
  failure(failed(dry, bus('feedback', mix('master'))), 'audio.terminal', [
    'parts',
    1,
    'input',
    'inputs',
    0,
  ])
  const cycle = failure(failed(out('a'), bus('a', mix('b')), bus('b', mix('a'))), 'audio.cycle', [
    'parts',
    1,
    'input',
    'inputs',
    0,
  ])
  assert.deepEqual(cycle.context.cycle, ['a', 'b', 'a'])
})
test('a shared control has one value slot, independent smoothing and an identical unit and range', () => {
  const volume = control('level', normalized(), milliseconds(90))
  const plan = compileAudioGraph(
    audioGraph(
      'Group',
      out('air'),
      bus(
        'air',
        sampleSource('wind'),
        gain(volume),
        gain(control('level', normalized(), milliseconds(70))),
      ),
    ),
  )
  assert.deepEqual(
    plan.buses[0].stages.map((s) => s.value),
    [
      { slot: 0, tau: 0.09 },
      { slot: 0, tau: 0.07 },
    ],
  )
  assert.deepEqual(value(plan.sample({ level: 0.5 })), [0.5])
  const wrong = audioGraph(
    'Mixed',
    out('air'),
    bus('air', sampleSource('wind'), gain(volume), pan(control('level', range('ratio', -1, 1)))),
  )
  const error = failure(compileAudioGraphResult(wrong), 'audio.control', [
    'parts',
    1,
    'stages',
    1,
    'value',
    'id',
  ])
  assert.deepEqual(error.context.previous, ['parts', 1, 'stages', 0, 'value', 'id'])
  const unit = JSON.parse(JSON.stringify(wet))
  unit.parts[1].stages[1].value.range.unit = 'Hz'
  failure(compileAudioGraphResult(unit), 'unit.mismatch', [
    'parts',
    1,
    'stages',
    1,
    'value',
    'range',
    'unit',
  ])
  const fast = audioGraph(
    'NoTick',
    out('x'),
    bus('x', sampleSource('water'), gain(control('a', normalized(), seconds(0.0000001)))),
  )
  failure(compileAudioGraphResult(fast), 'audio.precision', ['parts', 1, 'stages', 0, 'value', 'tau'])
})
test('control errors are complete data, never evaluate accessors and never partially publish a frame', () => {
  const plan = compileAudioGraph(wet)
  const first = value(plan.sample(levels))
  failure(plan.sample({ wind: 1, high: 500 }), 'audio.missing', ['controls', 'cutoff'])
  failure(plan.sample({ ...levels, side: -1.1 }), 'audio.range', ['controls', 'side'])
  failure(plan.sample({ ...levels, typo: 1 }), 'audio.unknown', ['controls', 'typo'])
  let reads = 0
  const trap = Object.defineProperty({ ...levels }, 'side', {
    get() {
      reads++
      return 0.1
    },
  })
  const bad = plan.sample(trap)
  assert.equal(bad.ok, false)
  assert.equal(reads, 0)
  assert.deepEqual(value(plan.sample(levels)), first)
  assert.ok(Object.isFrozen(first))
})
test('an earlier rejection prevents graph assembly, even through a nested set of parts', () => {
  const noInput = err(issue('clip.absent', { kind: 'rejection' }))
  const refused = audioGraphResult('Denied', ok(wind), [ok(water), noInput])
  assert.deepEqual(refused, noInput)
  assert.deepEqual(
    value(audioGraphResult('Ready', ok([dry]), ok(water), replaceBus(out('air', 'brook')))),
    { ...wet, id: 'Ready' },
  )
})
