import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { channel, clip, compileClip, keyframe, track } from '../../../src/engine/animation/index.js'
import {
  game,
  component,
  derive,
  entity,
  ref,
  frequency,
  gameTime,
  seconds,
} from '../../../src/engine/composition/index.js'
import {
  animate,
  atTick,
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  expose,
  inlet,
  signal,
  signals,
} from '../../../src/engine/signals/index.js'
import { quantity, range } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, root, processRun } from './process.js'
const examples = 'packages/cli/examples/'
const source = examples + 'stride.clip.yaml'
const targets = examples + 'ankle.inlets.yaml'
const doc = (file: string) => parse(readFileSync(root + file, 'utf8'))
const plan = compileClip(doc(source))
const playhead = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const drive = plan.signals(playhead)
const stage = expose(entity('Stage', derive('elapsed', gameTime())), playhead)
const ankle = entity('Ankle', component('height', 0), component('pitch', -20))
const rig = cadence('rig', frequency(4))
const feet = inlet(ref('Ankle', 'height'), range('m', 0, 0.16), rig)
const pitch = inlet(ref('Ankle', 'pitch'), range('deg', -20, 30), rig)
const json = (value: unknown) => JSON.stringify(value)
const connect = ['connect', 'clip', '-f', source, '--signal', '-']
const links = [...connect, '--targets', targets]

test('channel outputs retain their source, steps and original clock, including reversed playheads', () => {
  const original = cli(connect, 0, json(playhead)).value
  assert.deepEqual(original, drive)
  const reverse = animate(
    track('s', keyframe(seconds(0), quantity('s', 1)), keyframe(seconds(1), quantity('s', 0))),
    playhead,
  )
  const next = plan.signals(reverse)
  assert.deepEqual(cli(connect, 0, json(reverse)).value, next)
  const selected = processRun([...connect, '--channel', 'pitch', '--pass-through'], json(reverse))
  assert.equal(selected.status, 0, selected.stderr + selected.stdout)
  assert.deepEqual(JSON.parse(selected.stdout), next.pitch)
  const latest = next.pitch.steps.at(-1)
  assert.ok(latest?.kind === 'animate')
  assert.deepEqual(latest.track, plan.ir.channels[1].track)
})

test('sample a synchronized pair on one cadence and resume between ticks without shifting the pose', async (t) => {
  const { dir, call } = await project(t)
  assert.deepEqual(doc(examples + 'ankle.entity.yaml'), ankle)
  assert.deepEqual(doc(targets), { pitch, clearance: feet })
  const expected = signals(
    'Step',
    game(stage, ankle),
    bind(feet, atTick(rig, drive.clearance)),
    bind(pitch, atTick(rig, drive.pitch)),
  )
  const base = cli([
    'compose',
    'game',
    '-f',
    examples + 'stage.entity.yaml',
    '--with',
    examples + 'ankle.entity.yaml',
  ]).value
  assert.deepEqual(base, expected.game)
  await writeFile(join(dir, 'game.json'), json(base))
  const tick = call(['export', 'port', 'Stage.elapsed', '-f', 'game.json', '--emit', 'signal']).value
  const bindings = processRun([...links, '--sample', '--pass-through'], json(tick))
  assert.equal(bindings.status, 0, bindings.stdout + bindings.stderr)
  assert.deepEqual(JSON.parse(bindings.stdout), expected.bindings)
  const actual = call(
    ['create', 'signals', 'Step', '--game', 'game.json', '--stdin'],
    0,
    bindings.stdout,
  ).value
  assert.deepEqual(actual, expected)
  await writeFile(join(dir, 'stride.json'), json(actual))
  const run = (at: string) => call(['simulate', 'signals', '-f', 'stride.json', '--at', at]).value
  for (const at of [0, 0.25, 0.49, 0.5, 0.75, 1]) {
    const result = run(String(at))
    const reference = unwrap(plan.read(Math.floor(at * 4) / 4))
    assert.equal(result.state.values['Ankle.height'], reference.clearance.value)
    assert.equal(result.state.values['Ankle.pitch'], reference.pitch.value)
    assert.deepEqual(result.links, compileSignals(expected).links)
  }
  const saved = call(['create', 'snapshot', '-f', 'stride.json', '--at', '475ms']).value
  const later = call(['inspect', 'snapshot', '--stdin', '--at', '750ms'], 0, json(saved)).value
  assert.deepEqual(later.state, run('750ms').state)
  const raw = cli(links, 0, json(tick)).value
  const bad = call(['create', 'signals', 'Step', '--game', 'game.json', '--stdin'], 1, json(raw))
  assert.equal(bad.error.code, 'signal.clock')
  const expectedFailure = compileSignalsResult(signals('Step', base, raw))
  assert.ok(!expectedFailure.ok)
  assert.deepEqual(bad.error, expectedFailure.error)
  assert.deepEqual(bad.locations[0].source, [0, 'target', 'clock'])
})

test('partial targets are explicit, extraneous names, ambiguous inputs and an overflowing step reject', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'clip.json'), json(plan.ir))
  await writeFile(join(dir, 'clock.json'), json(playhead))
  const command = [
    'connect',
    'clip',
    '-f',
    'clip.json',
    '--signal',
    'clock.json',
    '--targets',
    '-',
    '--sample',
  ]
  assert.deepEqual(call(command, 0, json({ pitch })).value, [bind(pitch, atTick(rig, drive.pitch))])
  const issue = call(command, 1, stringify({ wrong: pitch }))
  assert.equal(issue.error.code, 'channel.missing')
  assert.deepEqual(issue.locations[0].source, ['wrong'])
  assert.equal(call(command, 1, '{}').error.code, 'channel.empty')
  assert.equal(cli([...links, '--channel', 'pitch'], 1).error.code, 'input.conflict')
  assert.equal(cli([...connect, '--sample'], 1).error.code, 'input.conflict')
  assert.equal(cli([...connect, '--targets', '-'], 1).error.code, 'input.conflict')
  const long = { ...playhead, steps: Array(16).fill({ kind: 'convert', to: 's' }) }
  const failed = cli(connect, 1, json(long))
  assert.equal(failed.error.code, 'schema.invalid')
  assert.equal(failed.locations[0].file, '-')
  assert.deepEqual(failed.locations[0].source, ['steps'])
})

test('large playheads stay shared until the engine checks the expanded declaration budget', async () => {
  const registry = createRegistry()
  const command = parseArgv(
    ['connect', 'clip', '-f', 'crowd.json', '--signal', 'long.json'],
    registry,
    'many',
  ).command
  const many = clip(
    Array.from({ length: 128 }, (_, i) => channel('step' + i, plan.ir.channels[0].track)),
  )
  const slow = animate(
    track(
      's',
      Array.from({ length: 500 }, (_, i) => keyframe(seconds(i), quantity('s', i))),
    ),
    playhead,
  )
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (file: string) => json(file === 'crowd.json' ? many : slow),
  }
  const denied = await execute(command, host, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'declaration.limit')
  const one = await execute(
    { ...command, arguments: { ...command.arguments, channel: 'step7' } },
    host,
    registry,
  )
  assert.ok(one.ok, JSON.stringify(one).slice(0, 180))
  assert.deepEqual(one.value, plan.signals(slow).clearance)
})
