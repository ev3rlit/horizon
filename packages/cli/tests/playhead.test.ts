import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compilePlayhead,
  playhead,
  playWhen,
  pauseWhen,
  resumeWhen,
  seekWhen,
  stopWhen,
} from '../../../src/engine/animation/index.js'
import {
  compileGame,
  game,
  at,
  event,
  seconds,
  payload,
  cue,
  field,
  numberInput,
} from '../../../src/engine/composition/index.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, processRun, root } from './process.js'
const file = 'packages/cli/examples/lift.playhead.yaml'
const replay = 'packages/cli/examples/lift.controls.json'
const source = ['playhead', '-f', file]
const controller = playhead(
  'Lift',
  playWhen(at(seconds(0))),
  pauseWhen(at(seconds(0.25))),
  resumeWhen(at(seconds(0.75))),
  seekWhen(event('scrub'), payload()),
  stopWhen(event('reset')),
)
const inputs = [cue(seconds(1.25), 'scrub', 0.125), cue(seconds(1.75), 'reset', 0)]
const plan = compilePlayhead(controller)
const program = compileGame(game(plan.entity))
const json = (v: unknown) => JSON.stringify(v)
test('an independent playhead links to real game IR, exposes its channels and can become a scenario feature', () => {
  assert.deepEqual(cli(['validate', ...source]).value, {
    kind: 'playhead',
    valid: true,
    entities: 1,
    systems: 0,
  })
  assert.deepEqual(parse(readFileSync(root + file, 'utf8')), controller)
  assert.deepEqual(JSON.parse(readFileSync(root + replay, 'utf8')), inputs)
  const raw = processRun(['validate', 'playhead', '--stdin', '--pass-through'], json(controller))
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), controller)
  assert.deepEqual(cli(['compile', ...source]).value, program.ir)
  assert.deepEqual(cli(['explain', ...source]).value, program.graph)
  const feature = gameFeatures.use('playhead', { id: controller.id, controls: controller.controls })
  for (const [key, data] of Object.entries({
    entity: plan.entity,
    playing: plan.playing,
    time: plan.time,
    position: plan.position,
    feature,
  })) {
    const exported = processRun(['compile', ...source, '--emit', key, '--pass-through'])
    assert.equal(exported.status, 0, exported.stdout + exported.stderr)
    assert.deepEqual(JSON.parse(exported.stdout), data)
  }
})
test('pause, resume, seek and stop agree with the reference inspector, integer positions and snapshot continuation', () => {
  const result = processRun([file, '--replay=' + replay, '--at=1.5s', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(result.status, 0, result.stderr + result.stdout)
  const { ok, ...reference } = JSON.parse(result.stdout)
  assert.equal(ok, true)
  const actual = cli(['replay', ...source, '--replay', replay, '--at', '1500ms', '--trace']).value
  assert.deepEqual(actual, reference)
  const run = program.prepare({ inputs })
  try {
    for (const [time, position, playing] of [
      [0.125, 125000, 1],
      [0.25, 250000, 0],
      [0.625, 250000, 0],
      [0.75, 250000, 1],
      [1, 500000, 1],
      [1.25, 125000, 1],
      [1.5, 375000, 1],
      [1.75, 0, 0],
      [2, 0, 0],
    ]) {
      run.advanceTo(time)
      const frame = cli(['simulate', ...source, '--replay', replay, '--at', String(time)]).value
      assert.deepEqual(frame.state, run.inspect())
      assert.equal(frame.state.values['Lift.position'], position)
      assert.equal(frame.state.values['Lift.playing'], playing)
    }
  } finally {
    run.dispose()
  }
  const paused = cli(['create', 'snapshot', '-f', file, '--replay', replay, '--at', '625ms']).value
  const resumed = cli(['inspect', 'snapshot', '--stdin', '--at', '1500ms'], 0, json(paused)).value
  assert.deepEqual(resumed.state, actual.state)
  const selected = cli([
    'inspect',
    'entity',
    'Lift',
    '-f',
    file,
    '--replay',
    replay,
    '--at',
    '1500ms',
  ]).value
  assert.deepEqual(selected.status.values, {
    playing: 1,
    origin: 1250000,
    offset: 125000,
    position: 375000,
    elapsed: 0.375,
  })
})
test('control and runtime failures select their authored declaration or input without exposing generated entity slots', () => {
  const duplicate = playhead(controller, resumeWhen(at(seconds(0.25000001))))
  const issue = cli(['validate', 'playhead', '--stdin'], 1, stringify(duplicate))
  assert.equal(issue.error.code, 'animation.controlConflict')
  assert.deepEqual(issue.locations[0].source, ['controls', 5, 'trigger', 'time'])
  const bad = playhead(
    'Wrong',
    seekWhen(event('scrub', field('to', numberInput(0, 2))), payload('typo')),
  )
  const link = cli(['compile', 'playhead', '--stdin'], 1, json(bad))
  assert.equal(link.error.code, 'input.unknownField')
  assert.deepEqual(link.locations[0].source, ['controls', 0, 'seconds', 'field'])
  const failed = cli(
    ['replay', ...source, '--replay', '-', '--at', '1.5s'],
    1,
    json([cue(seconds(1), 'scrub', -1)]),
  )
  assert.equal(failed.error.code, 'time.duration')
  assert.equal(failed.locations[0].file, file)
  assert.deepEqual(failed.locations[0].source, ['controls', 3, 'seconds'])
  assert.equal(failed.observed.state.values['Lift.position'], 500000)
  const wrong = cli(['replay', ...source, '--replay', '-'], 1, json([cue(seconds(1), 'bogus', 2)]))
  assert.equal(wrong.locations[0].file, '-')
  assert.deepEqual(wrong.locations[0].source, [0])
})
