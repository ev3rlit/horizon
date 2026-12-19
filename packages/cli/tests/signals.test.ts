import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  bounds,
  component,
  cue,
  emit,
  entity,
  event,
  frequency,
  game,
  payload,
  ref,
  seconds,
  set,
  when,
} from '../../../src/engine/composition/index.js'
import {
  bind,
  atTick,
  cadence,
  compileSignals,
  compileSignalsResult,
  inlet,
  remap,
  signal,
  signals,
} from '../../../src/engine/signals/index.js'
import { accelerationRange, normalized } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
const physics = cadence('physics', frequency(60))
const scene = game(
  entity('Audio', component('level', 0.5), when(event('mix'), set('level', payload()))),
  entity('Player', component('tension', 0.75), when(event('alarm'), set('tension', payload()))),
  entity(
    'Body',
    component('gravity', 2, bounds(0, 20)),
    when(physics.trigger, emit('sample', ref('gravity'))),
  ),
  entity('Display', component('gauge', 0)),
)
const reading = signal(ref('Audio', 'level'), normalized(), 'audio')
const driver = remap(atTick(physics, reading), normalized(), accelerationRange(2, 20))
const gravity = bind(inlet(ref('Body', 'gravity'), accelerationRange(0, 20), physics), driver)
const dial = bind(
  inlet(ref('Display', 'gauge'), normalized(), physics),
  atTick(physics, signal(ref('Player', 'tension'), normalized(), 'behavior')),
)
const score = signals('Link', scene, gravity, dial)
const path = 'packages/cli/examples/gravity.signals.yaml'
const source = readFileSync(root + path, 'utf8')
const json = (value: unknown) => JSON.stringify(value, null, 2)
const main = ['signals', '-f', path]
const plan = compileSignals(score)
function inspector(...args: string[]) {
  const out = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(out.status, 0, out.stderr + out.stdout)
  return JSON.parse(out.stdout)
}

test('a typed signal plan, reachable ranges, generated game and 60 samples match the engine inspector', () => {
  assert.deepEqual(parse(source), score)
  assert.deepEqual(cli(['get', 'schema', 'signals']).value, inspector('--schema=signals'))
  const raw = processRun(['validate', ...main, '--pass-through'])
  assert.equal(raw.status, 0, raw.stdout + raw.stderr)
  assert.equal(raw.stderr, '')
  assert.deepEqual(JSON.parse(raw.stdout), score)
  assert.deepEqual(cli(['validate', ...main]).value, {
    valid: true,
    kind: 'signals',
    entities: 5,
    systems: 0,
    links: 2,
  })
  const explanation = cli(['explain', ...main]).value
  assert.deepEqual(explanation, { links: plan.links, graph: plan.game.graph })
  const compiled = cli(['compile', 'signals', '--stdin'], 0, raw.stdout).value
  assert.deepEqual(compiled, plan.game.ir)
  assert.deepEqual(compiled, inspector(path, '--ir'))
  const flags = ['--at', '1s', '--trace']
  const direct = inspector(path, '--at=1s', '--trace')
  const value = cli(['simulate', ...main, ...flags]).value
  const second = cli(['simulate', 'game', '--stdin', ...flags], 0, json(compiled)).value
  for (const key of [
    'state',
    'graph',
    'changes',
    'outputs',
    'diagnostics',
    'effects',
    'decisions',
    'omitted',
  ]) {
    assert.deepEqual(value[key], direct[key], key)
    assert.deepEqual(value[key], second[key], key)
  }
  assert.deepEqual(value.links, plan.links)
  assert.deepEqual(
    value.outputs.map((row: { value: number }) => row.value),
    Array(60).fill(11),
  )
  assert.equal(value.state.values['Display.gauge'], 0.75)
})

test('signal execution supports headless replay, private reads, snapshot and session reuse without loading the source again', async (t) => {
  const { dir, call, session } = await project(t)
  const inputs = [cue(seconds(0), 'mix', 1), cue(seconds(0.025), 'mix', 0)]
  const subject = ['-f', 'scene.yaml', '--replay', 'mix.json', '--at', '50ms']
  await writeFile(join(dir, 'scene.yaml'), source)
  await writeFile(join(dir, 'mix.json'), json(inputs))
  const expected = plan.game.prepare({ inputs })
  try {
    expected.advanceTo(0.05)
    const raw = call(['replay', 'signals', ...subject]).value
    assert.deepEqual(raw.state, expected.inspect())
    assert.deepEqual(
      raw.outputs.map((row: { value: number }) => row.value),
      [20, 2, 2],
    )
    assert.deepEqual(call(['create', 'snapshot', ...subject]).value, expected.snapshot())
    const report = call(['inspect', 'entity', 'Body', ...subject]).value
    assert.equal(report.status.values.gravity, 2)
    const created = call(['create', 'session', 'summit', ...subject]).value
    await writeFile(join(dir, 'scene.yaml'), 'unavailable')
    const frame = call(['inspect', 'timer', 'Link#physics', ...session]).value
    assert.equal(frame.due, 66667)
    assert.equal(frame.session.revision, created.revision)
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, expected.snapshot())
  } finally {
    expected.dispose()
  }
})

test('failed signal groups publish no writes and locate the bad source while later recording frames recover', async (t) => {
  const { dir, call } = await project(t)
  const replay = [cue(seconds(0), 'alarm', 2), cue(seconds(0.02), 'alarm', 0.75)]
  const raw = '\uFEFF# 🎹 입력\r\n' + source.replaceAll('\n', '\r\n')
  await writeFile(join(dir, 'alarm.json'), json(replay))
  await writeFile(join(dir, 'scene.yaml'), raw)
  const flags = ['-f', 'scene.yaml', '--replay', 'alarm.json', '--at', '34ms']
  const result = call(['replay', 'signals', ...flags], 1)
  const run = plan.game.prepare({ inputs: replay })
  try {
    const failure = run.tryAdvanceTo(0.034)
    assert.ok(!failure.ok)
    assert.deepEqual(result.error, failure.error)
    assert.equal(result.error.code, 'signal.outOfRange')
    assert.deepEqual(result.observed.state, run.inspect())
    assert.equal(result.observed.state.values['Body.gravity'], 2)
    assert.equal(result.observed.state.values['Display.gauge'], 0)
    const point = result.locations[0]
    assert.equal(point.file, 'scene.yaml')
    assert.deepEqual(point.path, failure.error.path)
    assert.equal(point.match, 'generated')
    assert.deepEqual(point.source, plan.sourcePath(failure.error.path))
    assert.deepEqual(point.source, ['bindings', 1, 'signal', 'source'])
    assert.match(raw.slice(point.start.offset, point.end.offset), /Player/)
    assert.deepEqual(result.observed.diagnosticLocations[0][0].source, point.source)
    const later = call(['create', 'recording', ...flags, '--frequency', '60']).value
    const frames = call(['replay', 'recording', '--game', 'scene.yaml', '--stdin'], 0, json(later)).value
      .frames
    assert.deepEqual(frames, [...unwrap(plan.game.replay(later))])
    const last = frames.at(-1)
    assert.ok(last)
    assert.equal(last.state.values['Body.gravity'], 11)
    assert.equal(last.state.values['Display.gauge'], 0.75)
    const issues = call(['explain', 'failures', 'Link#physics', '-f', 'scene.yaml', '--locations']).value
    assert.deepEqual(issues.report, unwrap(plan.game.failurePaths('Link#physics')))
    assert.ok(
      issues.locations.some((item: { source: unknown }) => json(item.source) === json(point.source)),
    )
  } finally {
    run.dispose()
  }
})

test('compile-time unit, clock, space and writer errors retain the declaration path, and replay failures select the other file', async (t) => {
  const { dir, call } = await project(t)
  const registry = createRegistry()
  const request = parseArgv(['compile', 'signals', '--stdin'], registry, 'invalid').command
  for (const [field, value, code] of [
    ['space', 'screen', 'signal.space'],
    ['unit', 'ratio', 'unit.mismatch'],
    ['clock', 'wrong', 'signal.clock'],
    ['writer', 0, 'signal.writer'],
  ] as const) {
    const wiring = JSON.parse(json(score))
    const entry = wiring.bindings[1]
    if (field === 'space') entry.target.space = value
    if (field === 'unit') entry.target.range.unit = value
    if (field === 'clock') entry.signal.steps[0].clock.id = value
    if (field === 'writer') wiring.bindings.push(wiring.bindings[0])
    const body = json(wiring)
    const expected = compileSignalsResult(JSON.parse(body))
    assert.ok(!expected.ok)
    const result = await execute(
      request,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        stdin: async () => body,
        read: async () => assert.fail(),
      },
      registry,
    )
    assert.ok(!result.ok)
    assert.deepEqual(result.error, expected.error)
    assert.equal(expected.error.code, code)
    assert.deepEqual(result.locations![0].source, expected.error.path)
  }
  await writeFile(join(dir, 'invalid.json'), json([cue(seconds(0.01), 'notFound', 1)]))
  const failure = call(['replay', 'signals', '--stdin', '--replay', 'invalid.json'], 1, source)
  assert.equal(failure.locations[0].file, 'invalid.json')
  assert.equal(call(['validate', 'game', '--stdin'], 1, source).error.code, 'input.kind')
  assert.equal(call(['validate', 'signals', '--stdin'], 1, json(scene)).error.code, 'input.kind')
})

test('source review returns installed measure and signal details, compiler-aware definitions and preview errors', () => {
  for (const [file, value] of [
    [
      path,
      {
        signals: {
          bindings: 2,
          clocks: 1,
          values: [
            { target: 'Body.gravity', value: 11, unit: 'm/s2' },
            { target: 'Display.gauge', value: 0.75, unit: 'normalized' },
          ],
        },
      },
    ],
    [
      'packages/cli/examples/cruise.measure.yaml',
      { measure: { kind: 'quantity', unit: 'm/s', value: 20 } },
    ],
  ] as const) {
    const report = cli(['preview', 'source', '-f', file, '--at', '1s']).value
    const linked = cli(['validate', 'source', '-f', file]).value
    assert.equal(linked.valid, true)
    if ('signals' in value) {
      assert.deepEqual(linked.signals, { bindings: 2, clocks: 1 })
      assert.equal(report.outputs, 60)
      assert.deepEqual(report.signals, value.signals)
    } else {
      assert.deepEqual(linked.measure, value.measure)
      assert.deepEqual(report.measure, value.measure)
    }
  }
  const text = json(score)
  const index = text.lastIndexOf('"gravity"') + 2
  const definitions = cli(['resolve', 'source', '--stdin', '--offset', String(index)], 0, text).value
  assert.deepEqual(
    definitions.map((d: { path: unknown }) => d.path),
    [['game', 'entities', 2, 'components', 0, 'id']],
  )
  const choices = cli(['complete', 'source', '--stdin', '--offset', String(index - 1)], 0, text).value
  assert.deepEqual(
    choices.map((item: { label: string }) => item.label),
    ['gravity'],
  )
  const invalid = source.replace('initial: 0.5', 'initial: 1.5')
  assert.equal(cli(['diagnose', 'source', '--stdin'], 0, invalid).value.valid, true)
  const problem = cli(['preview', 'source', '--stdin', '--at', '1s'], 1, invalid)
  assert.equal(problem.error.code, 'signal.outOfRange')
  assert.deepEqual(problem.locations[0].source, ['bindings', 0, 'signal', 'source'])
})
