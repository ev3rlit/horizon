import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileSoundtrack, pcm, type OverloadPolicy } from '../../../src/engine/audio/index.js'
import { compileMeter } from '../../../src/engine/domains/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const examples = 'packages/cli/examples/'
const watch = examples + 'watch.soundtrack.json'
const input = examples + 'watch.sources.yaml'
const meter = examples + 'music.meter.yaml'
const song = readFileSync(root + watch, 'utf8')
const plan = compileSoundtrack(JSON.parse(song))
const mix = ['mix', 'soundtrack', '-f', watch, '--sources']
type Block = { sampleRate: number; channels: number[][] }
type Sources = Record<string, Block>
const sample: Sources = parse(readFileSync(root + input, 'utf8'))
function direct(start: number, sources: Sources, policy?: OverloadPolicy) {
  const channels = (block: Block) => block.channels.map((row) => Float32Array.from(row))
  const inputs = Object.fromEntries(
    Object.entries(sources).map(([id, b]) => [id, pcm(b.sampleRate, ...channels(b))]),
  )
  const first = Object.values(inputs)[0]
  const output = pcm(first.sampleRate, ...first.channels.map((row) => new Float32Array(row.length)))
  const report = unwrap(plan.mixInto(start, inputs, output, policy))
  return {
    report,
    pcm: { sampleRate: output.sampleRate, channels: output.channels.map((row) => Array.from(row)) },
  }
}
test('mix an exact planar block and pipe it to the engine RMS meter and replay', () => {
  const args = [...mix, input, '--start', '6', '--read-only']
  const expected = direct(6, sample)
  assert.deepEqual(cli(args).value, expected)
  assert.deepEqual(cli([...args, '--emit', 'report']).value, expected.report)
  const pipe = processRun([...args, '--emit', 'pcm', '--pass-through'])
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.equal(pipe.stderr, '')
  assert.deepEqual(JSON.parse(pipe.stdout), expected.pcm)
  const reading = cli(['query', 'meter', '-f', meter, '--pcm', '-'], 0, pipe.stdout).value
  const measure = compileMeter(parse(readFileSync(root + meter, 'utf8')))
  assert.deepEqual(
    reading,
    unwrap(measure.read(4, ...expected.pcm.channels.map((row) => Float32Array.from(row)))),
  )
  const after = cli(['replay', 'meter', '-f', meter, '--replay', '-'], 0, JSON.stringify(reading.inputs))
  assert.deepEqual(reading.inputs.at(-1)?.value, { level: after.value.state.values['Music.amplitude'] })
})
test('reject overloads atomically and distinguish clipping from explicitly floating output', () => {
  const full = Object.fromEntries(
    Object.keys(sample).map((id) => [
      id,
      {
        sampleRate: 4,
        channels: [
          [1, -1],
          [1, -1],
        ],
      },
    ]),
  )
  const args = [...mix, '-', '--start', '6']
  const raw = JSON.stringify(full)
  const failed = cli(args, 1, raw)
  assert.equal(failed.error.code, 'audio.overload')
  assert.deepEqual(failed.error.path, ['output', 'channels', 0, 0])
  assert.equal(failed.error.context.frame, 6)
  assert.equal(failed.locations, undefined)
  const pipe = processRun([...args, '--emit', 'pcm', '--pass-through'], raw)
  assert.equal(pipe.status, 1)
  assert.equal(pipe.stdout, '')
  assert.match(pipe.stderr, /audio.overload/)
  for (const policy of ['clip', 'float'] as const) {
    const response = cli([...args, '--policy', policy], 0, raw)
    assert.deepEqual(response.value, direct(6, full, policy))
    assert.equal(response.value.report.clipped, policy === 'clip' ? 4 : 0)
    assert.equal(response.value.report.overloads, 4)
    assert.ok(response.value.report.peak > 1)
    if (policy === 'float') {
      assert.ok(response.value.pcm.channels[0][0] > 1)
      assert.equal(
        cli(['query', 'meter', '-f', meter, '--pcm', '-'], 1, JSON.stringify(response.value.pcm)).error
          .code,
        'schema.invalid',
      )
    }
  }
})
test('validate muted samples before Float32 conversion and locate the actual offending input or missing stem', () => {
  const check = (
    modify: (data: Sources) => void,
    code: string,
    file: string,
    path: (number | string)[],
  ) => {
    const data = structuredClone(sample)
    modify(data)
    const bad = cli([...mix, '-'], 1, JSON.stringify(data))
    assert.equal(bad.error.code, code)
    assert.equal(bad.locations[0].file, file)
    assert.deepEqual(bad.locations[0].source, path)
  }
  check(
    (s) => {
      s.siren.channels[1][3] = 1 + Number.EPSILON
    },
    'schema.invalid',
    '-',
    ['siren', 'channels', 1, 3],
  )
  check(
    (s) => {
      s.ambient.sampleRate = 1000001
    },
    'audio.rate',
    '-',
    ['ambient', 'sampleRate'],
  )
  check(
    (s) => {
      s.battle.sampleRate = 5
    },
    'audio.rate',
    '-',
    ['battle', 'sampleRate'],
  )
  check(
    (s) => {
      s.siren.channels[1].pop()
    },
    'audio.length',
    '-',
    ['siren', 'channels', 1],
  )
  check(
    (s) => {
      s.battle.channels.pop()
    },
    'audio.channels',
    '-',
    ['battle', 'channels'],
  )
  check(
    (s) => {
      delete s.siren
    },
    'audio.missing',
    watch,
    ['music', 'parts', 2, 'id'],
  )
  check(
    (s) => {
      s.rain = s.siren
    },
    'audio.unknown',
    '-',
    ['rain'],
  )
  assert.equal(cli([...mix, '-'], 1, '{}').error.code, 'schema.invalid')
  assert.equal(
    cli(['mix', 'soundtrack', '--stdin', '--sources', '-'], 1, '{}').error.code,
    'input.conflict',
  )
  assert.equal(cli([...mix, input, '--start', '-1'], 1).ok, false)
  assert.equal(cli([...mix, input, '--start', '1.5'], 1).ok, false)
})
test('nonmonotonic 44.1 kHz seeks are block-independent and require execution permission before opening either operand', async () => {
  const registry = createRegistry()
  const run = async (start: number, length: number, permit = true) => {
    const data = Object.fromEntries(
      Object.keys(sample).map((id, i) => [
        id,
        { sampleRate: 44100, channels: [Array(length).fill((i + 1) / 10)] },
      ]),
    )
    const command = parseArgv(
      [...mix, input, '--start', String(start), '--emit', 'pcm'],
      registry,
      'sound',
    ).command
    const reads: string[] = []
    const value = await execute(
      command,
      {
        project: '.',
        permissions: permit ? ['read', 'filesystem', 'execute'] : ['read', 'filesystem'],
        read: async (file) => {
          reads.push(file)
          return file === watch ? song : JSON.stringify(data)
        },
      },
      registry,
    )
    if (!permit) {
      assert.ok(!value.ok)
      assert.equal(value.error.code, 'permission.denied')
      assert.deepEqual(reads, [])
      return []
    }
    assert.deepEqual(reads, [watch, input])
    assert.ok(value.ok)
    assert.deepEqual(value.value, direct(start, data).pcm)
    return (value.value as Block).channels[0]
  }
  await run(0, 4, false)
  const start = 44100 - 127
  const right = await run(start + 113, 144)
  const left = await run(start, 113)
  assert.deepEqual(await run(start, 257), [...left, ...right])
})

test('accept the last frame of a full block, preserve ordinary object-key stem names and return exact capacity paths', async () => {
  const registry = createRegistry()
  const manifest = JSON.stringify({
    kind: 'soundtrack',
    version: 1,
    music: { kind: 'music', version: 1, id: 'Keys', parts: [{ kind: 'stem', id: 'constructor' }] },
    outputs: [],
  })
  const args = parseArgv([...mix, input, '--emit', 'report'], registry, 'capacity').command
  async function read(length: number) {
    const row = Array(length).fill(0)
    row[length - 1] = -0.25
    const data = JSON.stringify({ constructor: { sampleRate: 1_000_000, channels: [row] } })
    return execute(
      args,
      {
        project: '.',
        permissions: ['read', 'filesystem', 'execute'],
        read: async (file) => (file === watch ? manifest : data),
      },
      registry,
    )
  }
  const full = await read(65_536)
  assert.ok(full.ok, JSON.stringify(full))
  assert.deepEqual(full.value, { frames: 65_536, start: 0, peak: 0.25, overloads: 0, clipped: 0 })
  const large = await read(65_537)
  assert.ok(!large.ok)
  assert.equal(large.error.code, 'audio.capacity')
  assert.deepEqual(large.locations?.[0].source, ['constructor', 'channels', 0])
  assert.equal(large.locations?.[0].file, input)
})
