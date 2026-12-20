import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { audioMeter, compileMeter, peak, verticalBody } from '../../../src/engine/domains/index.js'
import { frequency, seconds } from '../../../src/engine/composition/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { quantity, per, accelerationRange } from '../../../src/engine/units/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'
const music = 'packages/cli/examples/music.meter.yaml'
const pcm = 'packages/cli/examples/chorus.pcm.yaml'
const audio = cadence('audio', frequency(2))
const meter = audioMeter('Music', audio)
const samples = {
  sampleRate: 4,
  channels: [
    [0.5, -0.5, 0, 0],
    [-0.5, 0.5, 0, 0],
  ],
}
const toPlanar = (channels: number[][]) => channels.map((row) => Float32Array.from(row))
const json = (v: unknown) => JSON.stringify(v, null, 2)
const receiver = ['create', 'meter', 'Music', '--cadence', 'audio', '--frequency', '2']
const query = ['query', 'meter', '-f', music, '--pcm']
test('emit a typed meter and reusable envelope without canceling channels or padding a trailing frame', async () => {
  const raw = processRun([...receiver, '--pass-through'])
  assert.equal(raw.status, 0, raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), meter)
  assert.deepEqual(parse(await readFile(root + pcm, 'utf8')), samples)
  const level = compileMeter(meter)
  const reading = unwrap(level.read(4, ...toPlanar(samples.channels)))
  const measured = cli([...query, pcm]).value
  assert.deepEqual(measured, reading)
  assert.deepEqual(
    measured.inputs.map((event) => event.value),
    [{ level: 0.5 }, { level: 0 }],
  )
  assert.deepEqual(cli(['query', 'meter', '--stdin', '--pcm', pcm], 0, raw.stdout).value, reading)
  const pending = { ...samples, channels: samples.channels.map((c) => [...c, 1]) }
  assert.deepEqual(cli([...query, '-'], 0, json(pending)).value, { ...reading, frames: 5, pending: 1 })
  const replay = processRun([...query, '-', '--emit', 'replay', '--pass-through'], json(pending))
  assert.equal(replay.status, 0, replay.stdout)
  assert.equal(replay.stderr, '')
  assert.deepEqual(JSON.parse(replay.stdout), reading.inputs)
  const listen = ['replay', 'meter', '-f', music, '--replay', '-']
  assert.equal(
    cli([...listen, '--at', '500ms'], 0, replay.stdout).value.state.values['Music.amplitude'],
    0.5,
  )
  assert.equal(cli(listen, 0, replay.stdout).value.state.values['Music.amplitude'], 0)
  assert.deepEqual(cli([...query, '-'], 0, json({ sampleRate: 4, channels: [[]] })).value, {
    frames: 0,
    pending: 0,
    inputs: [],
  })
})

test('peak and RMS use the public fractional clock including its frame boundaries in the CLI and SDK', async () => {
  const mic = audioMeter('Mic', cadence('stage', frequency(3, seconds(0.5))), peak())
  const args = [
    'create',
    'meter',
    'Mic',
    '--cadence',
    'stage',
    '--frequency',
    '3',
    '--window',
    '500ms',
    '--analysis',
    'peak',
  ]
  assert.deepEqual(cli(args).value, mic)
  const channels = [[0, 0.1, -0.8, 0.25, -0.5, 0.5, 0, 0.75, 0.2, 0.3, 0.4, 0.6]]
  const source = json({ sampleRate: 13, channels })
  const reading = unwrap(compileMeter(mic).read(13, ...toPlanar(channels)))
  const run = ['query', 'meter', '-f', 'mic.yaml', '--pcm', '-', '--request-id', 'peak']
  const registry = createRegistry()
  const reads: string[] = []
  const host = {
    ...localEnvironment('.'),
    read: async (file: string) => {
      reads.push(file)
      return json(mic)
    },
    stdin: async () => source,
  }
  const response = await execute(parseArgv(run, registry, 'peak').command, host, registry)
  assert.ok(response.ok)
  assert.deepEqual(response.value, reading)
  assert.deepEqual(reads, ['mic.yaml'])
  assert.equal(reading.inputs[0].at, 0.166667)
  const denied = await execute(
    parseArgv(run, registry, 'peak').command,
    { ...host, permissions: ['read', 'filesystem'] },
    registry,
  )
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.deepEqual(reads, ['mic.yaml'])
})

test('validate PCM rate, layout and samples on the correct source before rounding, with no partial replay', () => {
  for (const [data, code, path] of [
    [{ sampleRate: 1, channels: [[0.5]] }, 'audio.resolution', ['sampleRate']],
    [{ sampleRate: 4, channels: [[0.5, 0.4], [0]] }, 'audio.length', ['channels', 1]],
    [
      { sampleRate: 4, channels: [[0.5, 0.4, 1 + Number.EPSILON]] },
      'schema.invalid',
      ['channels', 0, 2],
    ],
    [{ sampleRate: 4, channels: [[0.5, 0.4, '5']] }, 'schema.invalid', ['channels', 0, 2]],
    [{ sampleRate: 4, channels: [] }, 'schema.invalid', ['channels']],
    [{ sampleRate: 4, channels: Array.from({ length: 33 }, () => [1]) }, 'schema.invalid', ['channels']],
    [{ sampleRate: 2, channels: [Array(4097).fill(0)] }, 'audio.capacity', ['channels']],
  ] as const) {
    const out = cli([...query, '-', '--emit', 'replay', '--pass-through'], 1, json(data))
    assert.equal(out.error.code, code)
    assert.equal(out.locations[0].file, '-')
    assert.deepEqual(out.locations[0].source, path)
    assert.equal(out.value, undefined)
    assert.equal(out.observed, undefined)
  }
  assert.equal(cli(['query', 'meter', '--stdin', '--pcm', '-'], 1, '{}').error.code, 'input.conflict')
  assert.equal(cli([...receiver, '--window', '0kg'], 1).error.code, 'time.invalid')
  assert.equal(cli([...receiver, '--analysis', 'mean'], 1).error.code, 'schema.invalid')
})

test('assemble a vertical body from measure documents with engine velocity defaults and map nested errors to each operand', async (t) => {
  const { dir, call } = await project(t)
  const height = quantity('m', 100)
  const accepts = accelerationRange(0, 20)
  const gravity = per(quantity('N', 12), quantity('kg', 3))
  const docs = { 'height.json': height, 'bounds.json': accepts, 'start.json': quantity('m/s', 8) }
  for (const [path, value] of Object.entries(docs)) await writeFile(join(dir, path), json(value))
  const args = [
    'create',
    'motion',
    'Stone',
    '--cadence',
    'physics',
    '--frequency',
    '60',
    '--height',
    'height.json',
    '--gravity',
    '-',
    '--accepts',
    'bounds.json',
  ]
  const expected = verticalBody('Stone', cadence('physics', frequency(60)), { height, gravity, accepts })
  const result = call(args, 0, json(gravity)).value
  assert.deepEqual(result, expected)
  assert.deepEqual(call([...args, '--velocity', 'start.json'], 0, json(gravity)).value, {
    ...expected,
    velocity: docs['start.json'],
  })
  assert.deepEqual(
    call(['simulate', 'motion', '--stdin', '--at', '1s'], 0, json(result)).value.state.values[
      'Stone.gravity'
    ],
    4,
  )
  const failure = call(args, 1, json(per(quantity('N', 12), quantity('kg', 0))))
  assert.deepEqual(failure.error.path, ['gravity', 'right'])
  assert.equal(failure.locations[0].file, '-')
  assert.deepEqual(failure.locations[0].source, ['right'])
  await writeFile(join(dir, 'height.json'), json(quantity('s', 100)))
  const wrong = call(args, 1, json(gravity))
  assert.equal(wrong.locations[0].file, 'height.json')
  assert.deepEqual(wrong.locations[0].source, [])
  assert.equal(call([...args, '--velocity', '-'], 1, json(gravity)).error.code, 'input.conflict')
})
