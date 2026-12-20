import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { keyframe, pingPong, track, smoothStep } from '../../../src/engine/animation/index.js'
import {
  game,
  gameTime,
  entity,
  ref,
  derive,
  seconds,
  frequency,
} from '../../../src/engine/composition/index.js'
import { compileMotion, floorAt, verticalBody, withFloor } from '../../../src/engine/domains/index.js'
import {
  cadence,
  atTick,
  bind,
  signals,
  signal,
  animate,
  expose,
  compileSignals,
} from '../../../src/engine/signals/index.js'
import { quantity, range, convert, accelerationRange } from '../../../src/engine/units/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const json = (v: unknown) => JSON.stringify(v)
const yaml = (v: unknown) => stringify(v, { aliasDuplicateObjects: false })
const m = (n: number) => quantity('m', n)
const rise = pingPong(
  track(
    'm',
    keyframe(seconds(0), m(0), smoothStep()),
    keyframe(seconds(1), convert(quantity('cm', 400), 'm')),
  ),
)
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const stage = expose(entity('Stage', derive('elapsed', gameTime())), time)
const clock = cadence('physics', frequency(4))
const stone = compileMotion(
  withFloor(
    verticalBody('Stone', clock, {
      height: m(0),
      gravity: quantity('m/s2', 8),
      accepts: accelerationRange(0, 20),
    }),
    floorAt(m(0), range('m', 0, 4), 'land'),
  ),
)
const driver = animate(rise, time)
const ride = signals('Ride', game(stage, stone.entity), bind(stone.floor, atTick(clock, driver)))
const lift = 'packages/cli/examples/lift.track.yaml'
const connect = ['connect', 'track', '-f', lift, '--signal', '-']

test('animate a time signal without changing its clock, bind the result and replay the lift up to and beyond separation', async (t) => {
  const { call, dir } = await project(t)
  const actual = processRun([...connect, '--pass-through'], yaml(time))
  assert.equal(actual.status, 0, actual.stdout + actual.stderr)
  assert.deepEqual(JSON.parse(actual.stdout), driver)
  await writeFile(join(dir, 'floor.json'), json(stone.floor))
  await writeFile(join(dir, 'stage.json'), json(ride.game))
  const binding = call(
    ['connect', 'port', '--stdin', '--sample', '--target', 'floor.json'],
    0,
    actual.stdout,
  ).value
  const document = call(
    ['create', 'signals', 'Ride', '--game', 'stage.json', '--stdin'],
    0,
    json(binding),
  ).value
  assert.deepEqual(document, ride)
  const file = join(dir, 'ride.signals.yaml')
  await writeFile(file, yaml(document))
  const play = (at: string) =>
    call(['simulate', 'signals', '-f', 'ride.signals.yaml', '--at', at, '--trace']).value
  const high = play('1s')
  assert.equal(high.state.values['Stone.grounded'], 1)
  assert.equal(high.state.values['Stone.height'], 4)
  const falling = play('1250ms')
  assert.equal(falling.state.values['Stone.floor'], 3.375)
  assert.equal(falling.state.values['Stone.height'], 3.75)
  assert.equal(falling.state.values['Stone.grounded'], 0)
  const inspector = processRun([file, '--at=1250ms', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(inspector.status, 0, inspector.stdout + inspector.stderr)
  assert.deepEqual(JSON.parse(inspector.stdout), { ok: true, ...falling })
  const saved = call(['create', 'snapshot', '-f', 'ride.signals.yaml', '--at', '1.25s']).value
  const copy = call(['inspect', 'snapshot', '--stdin', '--at', '3s'], 0, json(saved)).value
  const final = play('3s')
  assert.deepEqual(copy.state, final.state)
  assert.deepEqual(copy.outputs, final.outputs)
  assert.equal(final.outputs.length, 1)
  assert.equal(final.outputs[0].time, 2)
  assert.equal(final.outputs[0].value, 8)
  assert.deepEqual(final.links, compileSignals(ride).links)
  assert.deepEqual(parse(await readFile(root + lift, 'utf8')), rise)
})
test('a second signal can apply a reversed time track, with command constraints enforced even before reading files', () => {
  const reverse = track(
    's',
    keyframe(seconds(0), quantity('s', 1)),
    keyframe(seconds(1), quantity('s', 0)),
  )
  const warped = animate(reverse, time)
  const response = cli(connect, 0, json(warped))
  assert.deepEqual(response.value, animate(rise, warped))
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'track', '--verb', 'connect']).value,
  )
  assert.ok(schema.safeParse(response).success)
  const invalid = cli(
    [
      'connect',
      'track',
      '-f',
      'missing.yaml',
      '--signal',
      'one.json',
      '--expression',
      'two.yaml',
      '--emit-command',
    ],
    1,
  )
  assert.equal(invalid.error.code, 'input.conflict')
  const badClock = cli(connect, 1, json({ ...time, source: { ...time.source, clock: 12 } }))
  assert.deepEqual(badClock.locations[0].source, ['source', 'clock'])
  const tooLong = cli(connect, 1, json({ ...time, steps: Array(16).fill({ kind: 'convert', to: 's' }) }))
  assert.deepEqual(tooLong.locations[0].source, ['steps'])
})
test('track and source failures in a supplied binding keep their locations when linking a game', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'ride.json'), json(ride.game))
  const original = JSON.parse(json(ride.bindings[0]))
  const run = (link: unknown) =>
    call(['create', 'signals', 'Ride', '-f', '-', '--game', 'ride.json'], 1, yaml(link))
  const wrong = structuredClone(original)
  wrong.signal.steps[0].track.keys[1].at = 0
  const badKey = run(wrong)
  assert.equal(badKey.error.code, 'animation.order')
  assert.deepEqual(badKey.locations[0].source, ['signal', 'steps', 0, 'track', 'keys', 1, 'at'])
  const wrongUnit = structuredClone(original)
  wrongUnit.signal.source.range.unit = 'm'
  const badUnit = run(wrongUnit)
  assert.equal(badUnit.error.code, 'unit.mismatch')
  assert.deepEqual(badUnit.locations[0].source, ['signal', 'source', 'range', 'unit'])
})
