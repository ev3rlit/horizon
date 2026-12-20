import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { PNG } from 'pngjs'
import { cameraAt, fps, type Frame } from '../../../src/engine/index.js'
import { createRegistry, type Environment } from '../src/index.js'
import { withCapture, type CaptureHost, type RecordingHost, type FrameEncoder } from '../src/capture.js'
import { runCli } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { workspaceResources } from '../src/workspace.js'
import { project } from './sessions.js'
import { root } from './process.js'

const movie = 'pass.mp4'
const file = 'pass.json'
const request = ['record', 'viewport', 'main', '-f', file, '--output', movie]
const clip = [...request, '--frame', '718', '--duration', '100ms']
const png = (width = 4, height = 2) => {
  const image = new PNG({ width, height })
  image.data.fill(128)
  return Buffer.from(PNG.sync.write(image))
}
// Minimal ISO BMFF envelopes for publication tests. The live path decodes a real movie.
function box(type: string, bytes = 8) {
  const data = Buffer.alloc(8 + bytes)
  data.writeUInt32BE(data.length, 0)
  data.write(type, 4, 4, 'ascii')
  return data
}
const valid = Buffer.concat([box('ftyp'), box('moov'), box('mdat')])
async function setup(t: TestContext) {
  const { dir } = await project(t)
  const world = JSON.parse(await readFile(root + 'packages/cli/examples/starter.world.json', 'utf8'))
  await writeFile(join(dir, file), JSON.stringify(world))
  const host = localEnvironment(dir)
  const base = createRegistry(...workspaceResources)
  const calls: string[] = []
  const frames: Frame[] = []
  const device =
    (read = (_index: number) => png()): CaptureHost =>
    () => ({
      resize() {
        calls.push('size')
      },
      prepare() {
        calls.push('prepare')
        return {
          draw() {
            calls.push('draw')
          },
          dispose() {
            calls.push('stage')
          },
        }
      },
      async capture(_stage, frame, restore) {
        assert.deepEqual(restore.pose, frame.pose)
        frames.push(frame)
        calls.push('read')
        return read(frames.length)
      },
      dispose() {
        calls.push('release')
      },
    })
  const render = device()
  const encoder = (overrides: Partial<FrameEncoder> = {}): FrameEncoder => ({
    async write(bytes, index) {
      calls.push('write:' + index)
      assert.deepEqual(Buffer.from(bytes), png())
      await new Promise<void>((done) => setImmediate(done))
      calls.push('ready')
    },
    async finish() {
      calls.push('finish')
      return valid
    },
    dispose() {
      calls.push('close')
    },
    ...overrides,
  })
  const encode: RecordingHost = ({ width, height, fps, frames, signal }) => {
    assert.deepEqual([width, height, fps, frames, signal.aborted], [4, 2, 24, 3, false])
    calls.push('open')
    return encoder()
  }
  const invoke = async (
    args: string[],
    code = 0,
    open: RecordingHost = encode,
    camera: CaptureHost = render,
    env: Environment = host,
  ) => {
    const reply = await runCli(
      [...args, '--project', dir, '--json'],
      withCapture(base, camera, open),
      'clip',
      () => env,
    )
    assert.equal(reply.code, code, reply.stdout || reply.stderr)
    assert.equal(reply.stderr, '')
    assert.equal(reply.stdout.trimEnd().split('\n').length, 1)
    return JSON.parse(reply.stdout)
  }
  const path = join(dir, movie)
  return { dir, world, path, host, base, calls, frames, device, render, encoder, encode, invoke }
}
test('a recording is opt-in, ordered, backpressured and published only after both devices close', async (t) => {
  const { dir, world, path, host, base, calls, frames, render, encode, invoke } = await setup(t)
  const stills = withCapture(base, render)
  assert.ok(!stills.schemas().has('recording-report'))
  const registry = withCapture(base, render, encode)
  assert.ok(registry.schemas().has('recording-report'))
  assert.ok(registry.resolve('inspect', 'viewport'))
  assert.ok(registry.resolve('capture', 'camera'))
  assert.equal(registry.resolve('record', 'viewport').op.effect, 'edit')
  const names = await runCli(
    ['complete', '--project', dir, '--', 'record', 'viewport', ''],
    registry,
    'clip',
    () => host,
  )
  assert.equal(names.stdout.trim(), 'main')
  assert.equal((await invoke([...clip, '--emit-command'])).verb, 'record')
  assert.deepEqual(calls, [])
  const result = (await invoke([...clip, '--dry-run', '--read-only'])).value
  const rev = await host.binaryFiles!.revision(valid)
  assert.deepEqual(result, {
    name: world.name,
    file: movie,
    frame: 718,
    lastFrame: 720,
    time: 718 / fps,
    pose: cameraAt(world.camera, 718 / fps),
    frames: 3,
    fps,
    duration: 3 / fps,
    quality: 'preview',
    viewport: { width: 960, height: 540 },
    width: 4,
    height: 2,
    bytes: valid.length,
    baseRevision: null,
    nextRevision: rev,
    applied: false,
  })
  assert.deepEqual(calls, [
    'size',
    'prepare',
    'draw',
    'read',
    'open',
    'write:718',
    'ready',
    'read',
    'write:719',
    'ready',
    'read',
    'write:720',
    'ready',
    'finish',
    'close',
    'stage',
    'release',
  ])
  assert.deepEqual(
    frames.map((x) => x.t),
    [718 / fps, 719 / fps, 720 / fps],
  )
  await assert.rejects(readFile(path), { code: 'ENOENT' })
  const exact = [...request, '--frame', '718', '--frames', '3']
  const applied = await invoke(exact, 0, encode, render, {
    ...host,
    binaryFiles: {
      ...host.binaryFiles!,
      async commit(...args) {
        assert.deepEqual(calls.slice(-3), ['close', 'stage', 'release'])
        await host.binaryFiles!.commit(...args)
      },
    },
  })
  assert.deepEqual(applied.value, { ...result, applied: true })
  assert.deepEqual(await readFile(path), valid)
  const again = await invoke([...clip, '--expected-revision', rev])
  assert.deepEqual(again.value, { ...applied.value, baseRevision: rev })
})
test('the requested interval and destination must be valid before any device opens', async (t) => {
  const { path, invoke, calls } = await setup(t)
  for (const [args, code] of [
    [request, 'input.required'],
    [[...clip, '--frames', '1'], 'input.conflict'],
    [[...request, '--frames', '0'], 'schema.invalid'],
    [[...request, '--duration', '0s'], 'record.duration'],
    [[...request, '--duration', '1kg'], 'time.invalid'],
    [[...request, '--frame', '720', '--frames', '2'], 'record.range'],
    [[...request, '--frame', '721', '--frames', '1'], 'camera.frame'],
    [[...request, '--duration', '30.1s'], 'record.range'],
    [[...clip, '--read-only'], 'permission.denied'],
    [[...clip, '--width', '8'], 'input.required'],
    [clip.map((x) => (x === movie ? '../pass.mp4' : x)), 'file.scope'],
    [clip.map((x) => (x === movie ? 'pass.webm' : x)), 'schema.invalid'],
  ] as [string[], string][]) {
    const { error } = await invoke(args, 1)
    assert.equal(error.code, code, JSON.stringify({ args, error }))
  }
  await writeFile(path, 'previous')
  for (const flags of [[], ['--dry-run', '--expected-revision', 'old']]) {
    assert.equal((await invoke([...clip, ...flags], 1)).error.code, 'revision.conflict')
  }
  assert.deepEqual(calls, [])
  assert.equal(await readFile(path, 'utf8'), 'previous')
})

test('the encoder and renderer close on bad frame data, invalid MP4, failed write, finish or close', async (t) => {
  const { path, host, invoke, render, device, encoder, calls, frames } = await setup(t)
  const previous = Buffer.from('previous')
  await writeFile(path, previous)
  const pinned = [...clip, '--expected-revision', await host.binaryFiles!.revision(previous)]
  const corrupt = Buffer.from(valid)
  corrupt.writeUInt32BE(0xffff, 16)
  for (const [expected, open, camera] of [
    [
      'record.encode',
      () => {
        throw Error('no device')
      },
    ],
    ['record.dimensions', () => encoder(), device((index) => png(index === 2 ? 2 : 4))],
    ['capture.png', () => encoder(), device((index) => (index === 2 ? Buffer.from('bad') : png()))],
    [
      'record.encode',
      () =>
        encoder({
          write(_bytes, frame) {
            if (frame === 719) throw Error('write')
          },
        }),
    ],
    [
      'record.encode',
      () =>
        encoder({
          finish() {
            throw Error('finish')
          },
        }),
    ],
    [
      'task.release',
      () =>
        encoder({
          dispose() {
            calls.push('close')
            throw Error('dispose')
          },
        }),
    ],
    ...[
      Buffer.alloc(0),
      valid.subarray(0, 24),
      corrupt,
      Buffer.concat([box('ftyp'), box('moov'), box('mdat', 0)]),
      Buffer.concat([box('ftyp'), box('mdat')]),
      Buffer.concat([valid, box('moov')]),
      Buffer.concat([valid, Buffer.alloc(2)]),
      Buffer.alloc(16 * 1024 * 1024 + 1),
    ].map((bytes) => ['record.mp4', () => encoder({ finish: () => bytes })]),
  ] as [string, RecordingHost, CaptureHost?][]) {
    calls.length = 0
    frames.length = 0
    let acquired = false
    const acquire: RecordingHost = async (options) => {
      const writer = await open(options)
      acquired = true
      return writer
    }
    const { error } = await invoke(pinned, 1, acquire, camera ?? render)
    assert.equal(error.code, expected, JSON.stringify(error))
    assert.deepEqual(calls.slice(-2), ['stage', 'release'])
    assert.equal(calls.filter((x) => x === 'close').length, acquired ? 1 : 0)
    assert.deepEqual(await readFile(path), previous)
  }
})
test('disposal cannot detach published bytes or overwrite a newer movie', async (t) => {
  const { path, invoke, encoder, host } = await setup(t)
  const output = Buffer.from(valid)
  const result = await invoke(clip, 0, () =>
    encoder({
      finish() {
        return output
      },
      dispose() {
        output.fill(0)
      },
    }),
  )
  assert.deepEqual(await readFile(path), valid)
  assert.equal(result.value.nextRevision, await host.binaryFiles!.revision(valid))
  const response = await invoke([...clip, '--expected-revision', result.value.nextRevision], 1, () =>
    encoder({
      async dispose() {
        await writeFile(path, 'external')
      },
    }),
  )
  assert.equal(response.error.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), 'external')
})
test('a late encoder closes once without consuming a frame after cancellation', async (t) => {
  const { path, host, render, invoke, calls, encoder } = await setup(t)
  const stop = new AbortController()
  let resolve!: (device: FrameEncoder) => void
  const blocked = new Promise<FrameEncoder>((done) => {
    resolve = done
  })
  const reply = await invoke(
    clip,
    1,
    () => {
      queueMicrotask(() => stop.abort())
      return blocked
    },
    render,
    { ...host, signal: stop.signal },
  )
  assert.equal(reply.error.code, 'task.cancelled')
  assert.deepEqual(calls.slice(-3), ['read', 'stage', 'release'])
  resolve(encoder())
  await new Promise<void>((done) => setImmediate(done))
  assert.deepEqual(calls.slice(-4), ['read', 'stage', 'release', 'close'])
  await assert.rejects(readFile(path), { code: 'ENOENT' })
})
test('abort between writes and deadline during finish release both devices without publication', async (t) => {
  const { path, host, render, invoke, calls, encoder } = await setup(t)
  const stop = new AbortController()
  const reply = await invoke(
    clip,
    1,
    () =>
      encoder({
        async write() {
          stop.abort()
        },
      }),
    render,
    { ...host, signal: stop.signal },
  )
  assert.equal(reply.error.code, 'task.cancelled')
  assert.deepEqual(calls.slice(-4), ['read', 'close', 'stage', 'release'])
  assert.equal(calls.filter((x) => x === 'read').length, 1)
  calls.length = 0
  const timeout = await invoke([...clip, '--timeout', '1500'], 1, () =>
    encoder({
      finish() {
        calls.push('finish')
        return new Promise(() => {})
      },
    }),
  )
  assert.equal(timeout.error.code, 'task.timeout')
  assert.deepEqual(calls.slice(-4), ['finish', 'close', 'stage', 'release'])
  await assert.rejects(readFile(path), { code: 'ENOENT' })
})
