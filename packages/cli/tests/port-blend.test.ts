import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { compileClip, compileTrack, keyframe, track } from '../../../src/engine/animation/index.js'
import {
  component,
  cue,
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
  atTick,
  bind,
  blend,
  cadence,
  clamp,
  compileSignals,
  convert,
  expose,
  inlet,
  remap,
  signal,
  signals,
  signalsSchema,
  animate,
} from '../../../src/engine/signals/index.js'
import { range, normalized, quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const examples = 'packages/cli/examples/'
const read = (file: string) => parse(readFileSync(root + examples + file, 'utf8'))
const speed = signal(ref('Runner', 'speed'), range('km/h', 0, 54), 'simulation')
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const runner = expose(
  entity('Runner', component('speed', 10.8), when(event('drive'), set('speed', payload()))),
  speed,
)
const rig = cadence('rig', frequency(4))
const foot = inlet(ref('Ankle', 'height'), range('m', 0, 0.3), rig)
const walk = compileClip(read('stride.clip.yaml')).signals(time).clearance
const sprint = animate(compileTrack(read('sprint.track.yaml')).ir, time)
const span = range('m/s', 2, 6)
const weight = remap(clamp(convert(speed, 'm/s'), span), span, normalized())
const mix = blend(walk, sprint, weight)
const base = game(read('stage.entity.yaml'), runner, read('ankle.entity.yaml'))
const scene = signals('Stride', base, bind(foot, atTick(rig, mix)))
const args = ['compose', 'port', '-f', 'walk.json', '--with', 'sprint.json', '--weight', '-']
const json = (value: unknown) => JSON.stringify(value)
test('blend separate port signals using another signal as weight without inventing a unit or clock', async (t) => {
  const { dir, call, flags } = await project(t)
  assert.deepEqual(read('runner.entity.yaml'), runner)
  await Promise.all(
    [
      ['walk', walk],
      ['sprint', sprint],
      ['foot', foot],
      ['game', base],
    ].map(([name, value]) => writeFile(join(dir, name + '.json'), json(value))),
  )
  const amount = cli(
    ['compose', 'port', '--stdin', '--with', examples + 'pace.steps.yaml'],
    0,
    json(speed),
  ).value
  assert.deepEqual(amount, weight)
  const combined = processRun([...args, ...flags, '--pass-through'], json(amount))
  assert.equal(combined.status, 0, combined.stdout + combined.stderr)
  assert.deepEqual(JSON.parse(combined.stdout), mix)
  const binding = call(
    ['connect', 'port', '--stdin', '--target', 'foot.json', '--sample'],
    0,
    combined.stdout,
  ).value
  const actual = call(
    ['create', 'signals', 'Stride', '--stdin', '--game', 'game.json'],
    0,
    json(binding),
  ).value
  assert.deepEqual(actual, scene)
  const plan = compileSignals(scene)
  const result = call(['simulate', 'signals', '--stdin', '--at', '250ms'], 0, json(actual)).value
  assert.deepEqual(result.links, plan.links)
  assert.deepEqual(result.links[0].sources, ['Stage.elapsed', 'Stage.elapsed', 'Runner.speed'])
  const reference = cli(
    ['query', 'measure', '--stdin'],
    0,
    json({ kind: 'convert', source: quantity('km/h', 10.8), to: 'm/s' }),
  ).value
  assert.deepEqual(reference, quantity('m/s', 3))
  assert.equal(result.state.values['Ankle.height'], 0.195)
})

test('the bad weight source identifies its nested origin, keeps the last pose, and recovers on the following tick', async (t) => {
  const { dir, call } = await project(t)
  const replay = [cue(seconds(0.3), 'drive', 60), cue(seconds(0.6), 'drive', 28.8)]
  await writeFile(join(dir, 'run.json'), json(scene))
  await writeFile(join(dir, 'pace.json'), json(replay))
  const play = ['-f', 'run.json', '--replay', 'pace.json', '--at', '750ms']
  const failure = call(['replay', 'signals', ...play], 1)
  assert.equal(failure.error.code, 'signal.outOfRange')
  assert.deepEqual(failure.locations[0].source, [
    'bindings',
    0,
    'signal',
    'steps',
    1,
    'weight',
    'source',
  ])
  assert.equal(failure.observed.state.values['Ankle.height'], 0.195)
  const recorded = call(['create', 'recording', ...play, '--frequency', '4']).value
  const frames = call(['replay', 'recording', '--game', 'run.json', '--stdin'], 0, json(recorded)).value
    .frames
  assert.deepEqual(frames, [...unwrap(compileSignals(scene).game.replay(recorded))])
  const last = frames.at(-1)
  assert.ok(last)
  assert.equal(last.state.values['Ankle.height'], 0.3)
})

test('three operands share one read cache, and failures are attributed to their own document', async () => {
  const registry = createRegistry()
  const action = (argv: string[]) => parseArgv(argv, registry, 'blend').command
  const paths: string[] = []
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (file: string) => {
      paths.push(file)
      return json(walk)
    },
    stdin: async () => json(weight),
  }
  const result = await execute(
    action(['compose', 'port', '-f', 'x.json', '--with', 'x.json', '--weight', '-']),
    host,
    registry,
  )
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(result.value, blend(walk, walk, weight))
  assert.deepEqual(paths, ['x.json'])
  paths.length = 0
  const failed = await execute(action(args), { ...host, stdin: async () => '{"kind":"fake"}' }, registry)
  assert.ok(!failed.ok)
  assert.equal(failed.locations?.[0].file, '-')
  const rejected = await execute(
    action(['compose', 'port', '-f', 'x.json', '--with', '-', '--weight', '-']),
    host,
    registry,
  )
  assert.ok(!rejected.ok)
  assert.equal(rejected.error.code, 'input.conflict')
  assert.deepEqual(paths, ['walk.json', 'sprint.json'])
})

test('the game linker checks both branches even at a weight of zero', () => {
  // Parse each wire occurrence independently, even though the SDK retains
  // a shared playhead across the two tracks.
  const invalid = signalsSchema.parse(scene)
  const step = invalid.bindings[0].signal.steps[1]
  assert.ok(step.kind === 'blend')
  step.weight = animate(
    track(
      'normalized',
      keyframe(seconds(0), quantity('normalized', 0)),
      keyframe(seconds(1), quantity('normalized', 0)),
    ),
    time,
  )
  assert.doesNotThrow(() => compileSignals(invalid))
  step.other.source.clock = 'external'
  const issue = cli(['compile', 'signals', '--stdin'], 1, json(invalid))
  assert.equal(issue.error.code, 'signal.clock')
  assert.deepEqual(issue.locations[0].source, [
    'bindings',
    0,
    'signal',
    'steps',
    1,
    'other',
    'source',
    'clock',
  ])
})
