import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  audioMeter,
  compileMeter,
  compileMotion,
  compileMotionResult,
  verticalBody,
} from '../../../src/engine/domains/index.js'
import { frequency, game, compileGame } from '../../../src/engine/composition/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { quantity, per, accelerationRange } from '../../../src/engine/units/index.js'
import { cli, root, processRun } from './process.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'
import { project, pin } from './sessions.js'
const meter = compileMeter(audioMeter('Music', cadence('audio', frequency(2))))
const motion = compileMotion(
  verticalBody('Stone', cadence('physics', frequency(60)), {
    height: quantity('m', 100),
    gravity: per(quantity('N', 12), quantity('kg', 3)),
    accepts: accelerationRange(0, 20),
  }),
)
const music = 'packages/cli/examples/music.meter.yaml'
const stone = 'packages/cli/examples/stone.motion.yaml'
const inputs = unwrap(
  meter.read(4, Float32Array.of(0.5, -0.5, 0, 0), Float32Array.of(-0.5, 0.5, 0, 0)),
).inputs
const json = (value: unknown) => JSON.stringify(value, null, 2)
function inspector(...args: string[]) {
  const out = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(out.status, 0, out.stderr + out.stdout)
  return JSON.parse(out.stdout)
}

test('standalone meter and motion declarations lower to inspector games, reusable entities and typed ports', () => {
  for (const [kind, plan, file, port, expected] of [
    ['meter', meter, music, 'amplitude', meter.amplitude],
    ['motion', motion, stone, 'gravity', motion.gravity],
  ] as const) {
    const raw = json(plan.ir)
    assert.deepEqual(cli(['get', 'schema', kind]).value, inspector('--schema=' + kind))
    assert.deepEqual(parse(readFileSync(root + file, 'utf8')), plan.ir)
    assert.deepEqual(cli(['validate', kind, '--stdin'], 0, raw).value, {
      valid: true,
      kind,
      entities: 1,
      systems: 0,
    })
    const saved = processRun(['validate', kind, '-f', file, '--pass-through'])
    assert.equal(saved.status, 0, saved.stderr + saved.stdout)
    assert.deepEqual(JSON.parse(saved.stdout), plan.ir)
    const built = processRun(['compile', kind, '--stdin', '--pass-through'], saved.stdout)
    assert.equal(built.status, 0, built.stderr + built.stdout)
    const scene = game(plan.entity)
    assert.deepEqual(JSON.parse(built.stdout), scene)
    assert.deepEqual(JSON.parse(built.stdout), inspector(file, '--ir'))
    assert.deepEqual(cli(['compile', kind, '-f', file, '--emit', 'entity']).value, plan.entity)
    const signal = processRun(['compile', kind, '-f', file, '--emit', port, '--pass-through'])
    assert.equal(signal.status, 0, signal.stdout)
    assert.deepEqual(JSON.parse(signal.stdout), expected)
    assert.deepEqual(cli(['explain', kind, '-f', file]).value, compileGame(scene).graph)
    assert.deepEqual(cli(['export', 'entity', plan.ir.id, '-f', file]).value, plan.entity)
  }
})

test('free fall matches inspector frames and resumes in a raw snapshot and an isolated named session', async (t) => {
  const path = ['-f', stone]
  const at = ['--at', '1s']
  const run = cli(['simulate', 'motion', ...path, ...at, '--trace']).value
  const actual = inspector(stone, '--at=1s', '--trace')
  assert.equal(run.kind, actual.kind)
  assert.deepEqual(run.state, actual.state)
  assert.deepEqual(run.changes, actual.changes)
  assert.equal(run.state.values['Stone.gravity'], 4)
  assert.ok(Math.abs(run.state.values['Stone.height'] - 98) < 1e-10)
  assert.ok(Math.abs(run.state.values['Stone.velocity'] + 4) < 1e-10)
  const timer = cli(['get', 'timers', ...path, ...at]).value.items[0]
  assert.equal(timer.rule, 'Stone#integrate')
  assert.equal(timer.due, 1016667)
  const saved = cli(['create', 'snapshot', ...path, '--at', '0.5s']).value
  assert.deepEqual(cli(['inspect', 'snapshot', '--stdin', ...at], 0, json(saved)).value.state, run.state)
  const { call } = await project(t)
  const started = call(
    ['create', 'session', 'fall', '--stdin', '--at', '0.5s'],
    0,
    json(motion.ir),
  ).value
  call(['step', 'session', 'fall', ...at, ...pin(started.revision)])
  const target = call(['inspect', 'entity', 'Stone', '--session', 'fall']).value
  assert.equal(target.status.values.height, run.state.values['Stone.height'])
  assert.deepEqual(
    cli(['replay', 'motion', ...path, ...at, '--replay', '-'], 0, '[]').value.state,
    run.state,
  )
})

test('directly measured replay cues reach the meter at the same tick in argv and the isolated SDK', async () => {
  const args = [
    'replay',
    'meter',
    '-f',
    music,
    '--replay',
    '-',
    '--at',
    '500ms',
    '--trace',
    '--request-id',
    'chorus',
  ]
  const response = cli(args, 0, json(inputs))
  assert.equal(response.value.state.values['Music.amplitude'], 0.5)
  const registry = createRegistry()
  const reads: string[] = []
  const actual = await execute(
    parseArgv(args, registry, 'chorus').command,
    {
      ...localEnvironment('.'),
      read: async (name) => {
        reads.push(name)
        return json(meter.ir)
      },
      stdin: async () => json(inputs),
    },
    registry,
  )
  assert.deepEqual(actual, response)
  assert.deepEqual(reads, [music])
  const replay = ['--replay', '-']
  assert.equal(
    cli(['inspect', 'entity', 'Music', '-f', music, ...replay], 0, json(inputs)).value.status.values
      .amplitude,
    0,
  )
  const invalid = cli(
    ['replay', 'meter', '-f', music, ...replay],
    1,
    json([{ ...inputs[0], value: { level: 1.2 } }]),
  )
  assert.equal(invalid.locations[0].file, '-')
  assert.deepEqual(invalid.locations[0].source, [0, 'value', 'level'])
})

test('preserve public unit and duration errors, reject mismatched executables and unsupported output ports', () => {
  for (const edit of [
    { height: quantity('kg', 1) },
    { accepts: accelerationRange(-1, 20) },
    { gravity: quantity('m/s2', 21) },
  ]) {
    const raw = { ...motion.ir, ...edit }
    const expected = compileMotionResult(raw)
    assert.ok(!expected.ok)
    const actual = cli(['validate', 'motion', '--stdin'], 1, json(raw))
    assert.deepEqual(actual.error, expected.error)
    assert.deepEqual(actual.locations[0].source, expected.error.path)
  }
  assert.equal(
    cli(['simulate', 'motion', '--stdin', '--at', '2kg'], 1, json(motion.ir)).error.code,
    'time.invalid',
  )
  assert.equal(cli(['compile', 'meter', '--stdin'], 1, json(motion.ir)).error.code, 'input.kind')
  assert.equal(cli(['validate', 'game', '--stdin'], 1, json(meter.ir)).error.code, 'input.kind')
  assert.equal(
    cli(['compile', 'motion', '--stdin', '--emit', 'amplitude'], 1, json(motion.ir)).error.code,
    'schema.invalid',
  )
})
