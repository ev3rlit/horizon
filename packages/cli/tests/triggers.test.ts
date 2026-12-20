import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  at,
  every,
  frequency,
  event,
  seconds,
  field,
  numberInput,
  integerInput,
  payload,
} from '../../../src/engine/composition/index.js'
import { playhead, playWhen, seekWhen } from '../../../src/engine/animation/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'
const create = ['create', 'trigger']
const stamp = field('position', numberInput(0, 60))
const take = field('take', integerInput(1, 20))
const skip = event('jump', '장면 이동', stamp, take)
const play = playWhen(at(seconds(0)))
const json = (v: unknown) => JSON.stringify(v)
test('at, every and frequency triggers use the actual clock and a timer shared by the playhead and game', () => {
  const actual = cli([...create, 'at', '250ms']).value
  assert.deepEqual(actual, at(seconds(0.25)))
  assert.deepEqual(cli([...create, 'every', '1ms']).value, every(seconds(0.001)))
  const signal = cli([...create, 'frequency', '--count', '3', '--window', '2s']).value
  assert.deepEqual(signal, frequency(3, seconds(2)))
  const controls = [
    play,
    cli(['create', 'control', 'pause', '--stdin'], 0, json(actual)).value,
    cli(['create', 'control', 'resume', '--stdin'], 0, json(signal)).value,
  ]
  const clock = cli(['create', 'playhead', 'Camera', '--stdin'], 0, json(controls)).value
  const frame = cli(['simulate', 'playhead', '--stdin', '--at', '1s'], 0, json(clock)).value
  assert.equal(frame.state.values['Camera.position'], 583333)
  assert.equal(frame.state.values['Camera.playing'], 1)
  const invalid = cli([...create, 'frequency', '--count', '1001']).value
  const linked = cli(['create', 'playhead', 'Camera', '--stdin'], 1, json(playWhen(invalid)))
  assert.equal(linked.error.code, 'schedule.frequency')
  assert.deepEqual(linked.locations[0].source, ['trigger', 'count'])
})
test('a labeled record event can be assembled, bound to a seek expression and replayed with bounded arguments', async (t) => {
  const { call, dir } = await project(t)
  const values = ['--type', 'number', '--min', '0', '--max', '60']
  const first = cli(['create', 'event-field', 'position', ...values]).value
  const second = cli([
    'create',
    'event-field',
    'take',
    '--type',
    'integer',
    '--min',
    '1',
    '--max',
    '20',
  ]).value
  assert.deepEqual([first, second], [stamp, take])
  const jump = [...create, 'event', 'jump', '--label', '장면 이동', '--fields', '-']
  const trigger = cli(jump, 0, json(first)).value
  await writeFile(join(dir, 'jump.yaml'), stringify(trigger))
  const all = call(['compose', 'trigger', '-f', 'jump.yaml', '--with', '-'], 0, json(second)).value
  assert.deepEqual(all, skip)
  assert.deepEqual(cli(jump, 0, stringify([first, second])).value, skip)
  const expr = payload(stamp)
  await writeFile(join(dir, 'destination.json'), json(expr))
  const control = call(
    ['create', 'control', 'seek', '--stdin', '--expression', 'destination.json'],
    0,
    json(all),
  ).value
  const film = call(['create', 'playhead', 'Film', '--stdin'], 0, json([play, control])).value
  assert.deepEqual(film, playhead('Film', play, seekWhen(skip, expr)))
  await writeFile(join(dir, 'film.json'), json(film))
  const args = ['create', 'replay', '--game', 'film.json', '--at', '1s', '--event', 'jump', '--value']
  const cues = call([...args, json({ position: 2.25, take: 3 })]).value
  const frame = call(
    ['replay', 'playhead', '-f', 'film.json', '--replay', '-', '--at', '1250ms'],
    0,
    json(cues),
  ).value
  assert.equal(frame.state.values['Film.position'], 2500000)
  for (const value of [{ position: 2.25, take: 3.5 }, { position: 61, take: 3 }, { take: 3 }]) {
    assert.equal(call([...args, json(value)], 1).error.code, 'input.field')
  }
})
test('field capacity is checked on the source and repeated names are diagnosed by the linker', () => {
  const fields = Array.from({ length: 32 }, (_, i) => field('cue' + i, integerInput(1, 4)))
  const argv = [...create, 'event', 'jump', '--fields', '-']
  assert.deepEqual(cli(argv, 0, json(fields)).value.fields, fields)
  const full = cli(argv, 1, json([...fields, take]))
  assert.equal(full.error.code, 'schema.invalid')
  assert.equal(full.locations[0].file, '-')
  assert.deepEqual(full.locations[0].source, [])
  const repeated = cli(argv, 0, json([take, take])).value
  const linked = cli(['create', 'playhead', 'Take', '--stdin'], 1, json(playWhen(repeated)))
  assert.equal(linked.error.code, 'input.duplicateField')
  assert.deepEqual(linked.locations[0].source, ['trigger', 'fields', 1, 'id'])
})
test('field and interval faults preserve their argument or document paths and require explicit input permission', async () => {
  const rejected = cli(
    ['create', 'event-field', 'take', '--type', 'integer', '--min', '0.1', '--max', '1'],
    1,
  )
  assert.deepEqual(rejected.error.path, ['arguments', 'min'])
  const fraction = ['create', 'event-field', 'take', '--type', 'integer', '--min', '0.1', '--max', '1']
  assert.deepEqual(cli([...fraction, '--emit-command'], 1).error, rejected.error)
  assert.equal(
    cli(['create', 'event-field', 'take', '--type', 'number', '--min', '3', '--max', '2'], 1).error.code,
    'input.range',
  )
  const bad = cli(
    [...create, 'event', 'jump', '--fields', '-'],
    1,
    stringify([stamp, { ...take, input: { ...take.input, min: 'oops' } }]),
  )
  assert.equal(bad.locations[0].file, '-')
  assert.deepEqual(bad.locations[0].source, [1, 'input', 'min'])
  assert.equal(cli([...create, 'every', '0.5ms'], 1).error.code, 'schema.invalid')
  assert.equal(cli([...create, 'at', '1kg'], 1).error.code, 'time.invalid')
  assert.equal(cli([...create, 'frequency'], 1).error.code, 'input.required')
  assert.equal(cli([...create, 'at', '1s', '--fields', '-'], 1).error.code, 'input.conflict')
  const registry = createRegistry()
  const run = (argv: string[]) =>
    execute(
      parseArgv(argv, registry, 'test').command,
      {
        project: '.',
        permissions: ['read'],
        read: async () => assert.fail('file'),
        stdin: async () => assert.fail('stdin'),
      },
      registry,
    )
  assert.ok((await run([...create, 'event', 'jump'])).ok)
  const denied = await run([...create, 'event', 'jump', '--fields', '-'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const complete = processRun(['complete', '--', ...create, '--fields', 'field.json', ''])
  assert.equal(complete.stdout, 'event\n')
})
