import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { parse } from 'yaml'
import { compileBlendTree } from '../../../src/engine/animation/index.js'
import { cue, frequency, game, ref, seconds } from '../../../src/engine/composition/index.js'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  convert,
  inlet,
  remap,
  signal,
  signals,
} from '../../../src/engine/signals/index.js'
import { quantity, range, normalized } from '../../../src/engine/units/index.js'
import { unwrap } from '../src/index.js'
import { project } from './sessions.js'
import { processRun, root } from './process.js'

const examples = 'packages/cli/examples/'
const source = examples + 'gait.blendTree.yaml'
const read = (file: string) => parse(readFileSync(root + examples + file, 'utf8'))
const tree = compileBlendTree(read('gait.blendTree.yaml'))
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const speed = signal(ref('Runner', 'speed'), range('km/h', 0, 54), 'simulation')
const axis = convert(speed, 'm/s')
const direct = signal(ref('Runner', 'velocity'), range('m/s', 0, 15), 'simulation')
const pose = tree.signals(time, axis)
const rig = cadence('rig', frequency(4))
const heel = inlet(ref('Ankle', 'height'), range(tree.bounds.heel.unit, 0, 0.375), rig)
const angle = inlet(ref('Ankle', 'pitch'), range(tree.bounds.angle.unit, -20, 60), rig)
const world = game(read('stage.entity.yaml'), read('runner.entity.yaml'), read('ankle.entity.yaml'))
const expected = signals(
  'Gait',
  world,
  bind(heel, atTick(rig, pose.heel)),
  bind(angle, atTick(rig, pose.angle)),
)
const connect = ['connect', 'blend-tree', '-f', 'tree.yaml', '--signal', 'time.json', '--driver', '-']
const json = (value: unknown) => JSON.stringify(value)
async function setup(t: TestContext) {
  const fixture = await project(t)
  const put = (file: string, value: unknown) => writeFile(join(fixture.dir, file), json(value))
  await Promise.all([
    put('tree.yaml', tree.ir),
    put('time.json', time),
    put('game.json', world),
    put('targets.json', { angle, heel }),
  ])
  return { ...fixture, put }
}

test('drive a named profile with two wire signals and preserve both transformation chains', async (t) => {
  const { call, put, flags } = await setup(t)
  assert.deepEqual(call(connect, 0, json(direct)).value, tree.signals(time, direct))
  const value = call(connect, 0, json(axis)).value
  assert.deepEqual(value, pose)
  const step = value.heel.steps[0]
  assert.ok(step.kind === 'blendTracks')
  assert.deepEqual(
    step.channel.stops.map((s) => s.at),
    [0, 3, 7],
  )
  const phase = signal(ref('Runner', 'phase'), normalized(), 'simulation')
  const elapsed = remap(phase, normalized(), range('s', 0, 1))
  await put('time.json', elapsed)
  const selected = processRun([...connect, ...flags, '--channel', 'angle', '--pass-through'], json(axis))
  assert.equal(selected.status, 0, selected.stderr + selected.stdout)
  assert.deepEqual(JSON.parse(selected.stdout), tree.signals(elapsed, axis).angle)
  const complete = processRun([
    'complete',
    '--json',
    '--',
    'connect',
    'blend-tree',
    '-f',
    source,
    '--channel',
    '',
  ])
  assert.equal(complete.status, 0, complete.stderr)
  assert.deepEqual(JSON.parse(complete.stdout).value, ['angle', 'heel'])
})

test('sample by channel identity across reordered clips, then resume between two ticks', async (t) => {
  const { call, put } = await setup(t)
  assert.deepEqual(read('gait.inlets.yaml'), { angle, heel })
  const links = call([...connect, '--targets', 'targets.json', '--sample'], 0, json(axis)).value
  assert.deepEqual(links, expected.bindings)
  const result = call(
    ['create', 'signals', 'Gait', '--game', 'game.json', '--stdin'],
    0,
    json(links),
  ).value
  assert.deepEqual(result, expected)
  await put('run.json', result)
  await put('speed.json', [cue(seconds(0.3), 'drive', 18)])
  const playback = ['-f', 'run.json', '--replay', 'speed.json']
  const run = (at: string) => call(['replay', 'signals', ...playback, '--at', at]).value
  for (const [at, velocity, position, rotation] of [
    [0.25, 3, 0.0625, 20],
    [0.5, 5, 0.25, 40],
    [0.75, 5, 0.125, 40],
  ]) {
    const frame = run(String(at))
    const pose = unwrap(tree.read(at, quantity('m/s', velocity)))
    assert.deepEqual(frame.links, compileSignals(expected).links)
    assert.equal(frame.state.values['Ankle.height'], pose.heel.value)
    assert.equal(frame.state.values['Ankle.pitch'], pose.angle.value)
    assert.deepEqual([pose.heel.value, pose.angle.value], [position, rotation])
  }
  const saved = call(['create', 'snapshot', ...playback, '--at', '475ms']).value
  const restored = call(['inspect', 'snapshot', '--stdin', '--at', '750ms'], 0, json(saved)).value
  assert.deepEqual(restored.state, run('750ms').state)
  await put('speed.json', [cue(seconds(0.3), 'drive', 60)])
  const failure = call(['replay', 'signals', ...playback, '--at', '500ms'], 1)
  assert.equal(failure.error.code, 'signal.outOfRange')
  assert.deepEqual(failure.locations[0].source, [
    'bindings',
    0,
    'signal',
    'steps',
    0,
    'driver',
    'source',
  ])
  assert.equal(failure.observed.state.values['Ankle.height'], 0.0625)
  assert.equal(failure.observed.state.values['Ankle.pitch'], 20)
})

test('preserve driver diagnostics, distinguish wire authoring from linking, and guard input conflicts', async (t) => {
  const { call, put } = await setup(t)
  const links = [...connect, '--targets', 'targets.json', '--sample']
  const wire = call(links, 0, json(speed)).value
  const issue = call(['create', 'signals', 'Gait', '--game', 'game.json', '--stdin'], 1, json(wire))
  const actual = compileSignalsResult({ ...expected, bindings: wire })
  assert.ok(!actual.ok)
  assert.deepEqual(issue.error, actual.error)
  assert.deepEqual(issue.locations[0].source, [
    0,
    'signal',
    'steps',
    0,
    'driver',
    'source',
    'range',
    'unit',
  ])
  await put('targets.json', { angle })
  assert.deepEqual(call(links, 0, json(axis)).value, [expected.bindings[1]])
  const bad = call(connect, 1, json({ ...axis, steps: [{ kind: 'unknown' }] }))
  assert.equal(bad.locations[0].file, '-')
  assert.deepEqual(bad.locations[0].source.slice(0, 2), ['steps', 0])
  assert.equal(call([...connect, '--channel', 'toe'], 1, json(axis)).error.code, 'channel.missing')
  assert.equal(call([...connect, '--sample'], 1).error.code, 'input.conflict')
  assert.equal(call([...links, '--channel', 'angle'], 1).error.code, 'input.conflict')
  assert.equal(call([...connect, '--targets', '-'], 1).error.code, 'input.conflict')
})
