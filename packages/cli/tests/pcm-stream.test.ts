import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { copyFile, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { audioMeter, compileMeter } from '../../../src/engine/domains/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { frequency } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, entry, processRun, root } from './process.js'
import { project } from './sessions.js'

const music = 'packages/cli/examples/music.meter.yaml'
const meter = compileMeter(audioMeter('Music', cadence('audio', frequency(2))))
const left = Float32Array.of(0.5, -0.5, 0, 0, 1),
  right = Float32Array.of(-0.5, 0.5, 0, 0, -1)
function pcm(...channels: Float32Array[]) {
  const buffer = Buffer.alloc(channels.length * 4 * channels[0].length)
  for (let i = 0; i < channels[0].length; i++)
    for (const [c, samples] of channels.entries())
      buffer.writeFloatLE(samples[i], 4 * (i * channels.length + c))
  return buffer
}
const raw = pcm(left, right)
const layout = ['--encoding', 'f32le', '--sample-rate', '4', '--channels', '2']
const query = ['query', 'meter', '-f', music, '--pcm', '-']
const stream = [...query, ...layout]
const expected = unwrap(meter.read(4, left, right))
const permissions = ['read', 'filesystem', 'execute'] as const
const registry = createRegistry()
const parse = (args: string[]) => parseArgv(args, registry, 'listen').command

test('interleaved Float32 files and pipes agree with planar PCM, including a fractional final window', async (t) => {
  const { dir, call } = await project(t)
  await copyFile(root + music, join(dir, 'music.yaml'))
  await writeFile(join(dir, 'choir.f32'), raw)
  const local = ['query', 'meter', '-f', 'music.yaml', '--pcm', 'choir.f32', ...layout]
  assert.deepEqual(call(local).value, expected)
  assert.deepEqual(cli(stream, 0, raw).value, expected)
  assert.deepEqual(cli(stream, 0, Buffer.alloc(0)).value, { inputs: [], frames: 0, pending: 0 })
  const sent = processRun([...stream, '--emit', 'replay', '--pass-through'], raw)
  assert.equal(sent.status, 0, sent.stdout + sent.stderr)
  assert.equal(sent.stderr, '')
  assert.deepEqual(JSON.parse(sent.stdout), expected.inputs)
  const session = cli(['replay', 'meter', '-f', music, '--replay', '-', '--at', '500ms'], 0, sent.stdout)
  assert.equal(session.value.state.values['Music.amplitude'], 0.5)
  const command = processRun([...stream, '--emit-command'])
  assert.equal(command.status, 0, command.stderr)
  await writeFile(join(dir, 'query.json'), command.stdout)
  const out = cli(['--request', '-'], 1, command.stdout)
  assert.equal(out.error.code, 'input.conflict')
})

test('any byte grouping and nonzero buffer offsets preserve frame boundaries, sample values and one receiver', async () => {
  const data = [0, 1, 2].map((n) =>
    Float32Array.from({ length: 5501 }, (_, i) => Math.fround(Math.sin(n + i / 15))),
  )
  const file = pcm(...data)
  const ref = unwrap(meter.read(997, ...data))
  const fields = [
    'query',
    'meter',
    '-f',
    'music.yaml',
    '--pcm',
    'choir.f32',
    '--encoding',
    'f32le',
    '--channels',
    '3',
    '--sample-rate',
    '997',
  ]
  class MusicStore implements Environment {
    project = '.'
    permissions = permissions
    #visits: string[] = []
    get visits() {
      return this.#visits
    }
    constructor(private stride: number) {}
    async read(key: string) {
      this.#visits.push(key)
      return JSON.stringify(meter.ir)
    }
    async *readChunks(key: string, _limit: number, signal: AbortSignal) {
      this.#visits.push(key)
      assert.equal(signal.aborted, false)
      const offset = Buffer.concat([Buffer.alloc(3), file])
      try {
        for (let i = 3; i < offset.length; i += this.stride) yield offset.subarray(i, i + this.stride)
      } finally {
        this.#visits.push('closed')
      }
    }
  }
  for (const size of [1, 3, 7, 101, 12288, 64001, file.length]) {
    const host = new MusicStore(size)
    const result = await execute(parse(fields), host, registry)
    assert.ok(result.ok)
    assert.deepEqual(result.value, ref)
    assert.deepEqual(host.visits, ['music.yaml', 'choir.f32', 'closed'])
  }
})

test('truncated frames, non-finite values after full pages and replay overflow publish no partial inputs', () => {
  for (const bytes of [1, 3, 4, 7]) {
    const result = cli(
      [...stream, '--emit', 'replay', '--pass-through'],
      1,
      raw.subarray(0, raw.length - bytes),
    )
    assert.equal(result.error.code, 'pcm.truncated')
    assert.equal(result.error.context.frameBytes, 8)
    assert.equal(result.value, undefined)
    assert.equal(result.observed, undefined)
  }
  for (const value of [NaN, Infinity, -1.125]) {
    const data = Buffer.alloc(8 * 1200)
    data.writeFloatLE(value, 8 * 1051 + 4)
    const result = cli(stream, 1, data)
    assert.equal(result.error.code, 'audio.sample')
    assert.equal(result.error.context.frame, 1051)
    assert.equal(result.error.context.byteOffset, 8 * 1051 + 4)
    assert.equal(result.error.path[1], 1)
    assert.equal(result.value, undefined)
  }
  const atCapacity = Buffer.alloc(8 * 2 * 4096)
  assert.equal(cli(stream, 0, atCapacity).value.inputs.length, 4096)
  const overflow = cli(stream, 1, Buffer.concat([atCapacity, Buffer.alloc(16)]))
  assert.equal(overflow.error.code, 'audio.capacity')
  assert.equal(overflow.value, undefined)
  assert.equal(overflow.observed, undefined)
})

test('enforce the binary read boundary, reject inconsistent flags and release a cancelled producer', async (t) => {
  const { call, dir } = await project(t)
  await copyFile(root + music, join(dir, 'music.yaml'))
  await symlink(root + music, join(dir, 'escape.f32'))
  await writeFile(join(dir, 'giant.f32'), '')
  await truncate(join(dir, 'giant.f32'), 256 * 1024 * 1024 + 1)
  for (const [file, code] of [
    ['escape.f32', 'file.scope'],
    ['../escape', 'file.scope'],
    ['.', 'input.file'],
    ['missing.f32', 'input.read'],
    ['giant.f32', 'input.limit'],
  ] as const) {
    const request = ['query', 'meter', '-f', 'music.yaml', '--pcm', file, ...layout]
    const out = call(request, 1)
    assert.equal(out.error.code, code)
    assert.deepEqual(out.error.path, ['arguments', 'pcm'])
  }
  const controller = new AbortController()
  const visited: string[] = []
  const host: Environment = {
    project: '.',
    permissions,
    signal: controller.signal,
    read: async () => {
      visited.push('meter')
      return JSON.stringify(meter.ir)
    },
    async *stdinBytes(signal) {
      try {
        yield raw
        controller.abort()
        assert.equal(signal.aborted, true)
        yield raw
      } finally {
        visited.push('closed')
      }
    },
  }
  for (const [args, code] of [
    [[...query, '--encoding', 'f32le'], 'input.required'],
    [[...query, '--channels', '2'], 'input.conflict'],
    [[...query, '--sample-rate', '4'], 'input.conflict'],
  ] as const) {
    const result = await execute(parse([...args]), host, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
  }
  assert.deepEqual(visited, [])
  const denied = await execute(parse(stream), { ...host, permissions: ['read', 'execute'] }, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const canceled = await execute(parse(stream), host, registry)
  assert.ok(!canceled.ok)
  assert.equal(canceled.error.code, 'command.cancelled')
  assert.deepEqual(visited, ['meter', 'closed'])
  const noBytes = await execute(parse(stream), { project: '.', permissions, read: host.read }, registry)
  assert.ok(!noBytes.ok)
  assert.equal(noBytes.error.code, 'input.stdin')
})

test('an external binary source is allowed only at the head of a JSON pipeline', async (t) => {
  const { dir, flags } = await project(t)
  await copyFile(root + music, join(dir, 'music.yaml'))
  const command = (id: string, args: string[]) => parseArgv([...args, ...flags], registry, id).command
  const head = command('pcm', [
    'query',
    'meter',
    '-f',
    'music.yaml',
    '--pcm',
    '-',
    ...layout,
    '--emit',
    'replay',
    '--pass-through',
  ])
  const tail = command('listen', ['replay', 'meter', '-f', 'music.yaml', '--replay', '-', '--at', '.5'])
  const flow = { kind: 'everlight.pipeline', version: 1, steps: [head, tail] }
  await writeFile(join(dir, 'sequence.json'), JSON.stringify(flow))
  const out = cli(['run', 'pipeline', '-f', 'sequence.json', ...flags], 0, raw)
  assert.equal(out.value.result.state.values['Music.amplitude'], 0.5)
  const invalid = {
    ...flow,
    steps: [command('unused', ['validate', 'meter', '-f', 'missing.yaml', '--pass-through']), head],
  }
  const got = cli(['run', 'pipeline', '--stdin', ...flags], 1, JSON.stringify(invalid))
  assert.equal(got.error.code, 'pipeline.input')
  assert.deepEqual(got.observed.pipeline, { index: 1, requestId: 'pcm', completed: [] })
  assert.equal(got.locations[0].source.at(-1), 'pcm')
})

test('a stalled binary pipe times out without waiting for EOF or printing partial replay', async () => {
  const proc = spawn(process.execPath, [...entry, ...stream, '--timeout', '80', '--json'], {
    cwd: root,
    timeout: 15000,
  })
  let stdout = '',
    stderr = ''
  proc.stdout.on('data', (chunk) => {
    stdout += chunk
  })
  proc.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  proc.stdin.write(raw)
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
    proc.once('error', reject)
    proc.once('close', (code, signal) => resolve([code, signal]))
  })
  assert.equal(signal, null)
  assert.equal(code, 1, stderr + stdout)
  assert.equal(stderr, '')
  const result = JSON.parse(stdout)
  assert.equal(result.error.code, 'input.timeout')
  assert.equal(result.value, undefined)
})
