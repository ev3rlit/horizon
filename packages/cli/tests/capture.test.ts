import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { PNG } from 'pngjs'
import {
  cameraAt,
  FlyCamera,
  type Renderer,
  type Frame,
  type Bookmark,
} from '../../../src/engine/index.js'
import { createRegistry, type Environment } from '../src/index.js'
import { withCapture, type CaptureHost } from '../src/capture.js'
import { runCli } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { workspaceResources } from '../src/workspace.js'
import { project } from './sessions.js'
import { root } from './process.js'

const saved = {
  id: 'ridge',
  label: 'North ridge',
  frame: 36,
  eye: [100, 260, 1100],
  target: [0, 100, -600],
  fov: 54,
}
const file = 'pass.json'
const shot = 'still.png'
const viewport = ['capture', 'viewport', 'main', '-f', file, '--output', shot]
const camera = ['capture', 'camera', 'ridge', '-f', file, '--output', shot]
const encode = (width: number, height: number, red = 40) => {
  const image = new PNG({ width, height })
  for (let i = 0; i < image.data.length; i += 4) image.data.set([red, 60, 80, 255], i)
  return Buffer.from(PNG.sync.write(image))
}
async function setup(t: TestContext) {
  const { dir } = await project(t)
  const world = JSON.parse(await readFile(root + 'packages/cli/examples/starter.world.json', 'utf8'))
  world.bookmarks = [saved]
  await writeFile(join(dir, file), JSON.stringify(world))
  const host = localEnvironment(dir)
  const base = createRegistry(...workspaceResources)
  const invoke = async (open: CaptureHost, argv: string[], code = 0, env: Environment = host) => {
    const result = await runCli(
      [...argv, '--project', dir, '--json'],
      withCapture(base, open),
      'still',
      () => env,
    )
    assert.equal(result.code, code, result.stdout || result.stderr)
    assert.equal(result.stderr, '')
    assert.equal(result.stdout.trimEnd().split('\n').length, 1)
    return JSON.parse(result.stdout)
  }
  return { dir, world, host, base, invoke }
}

test('the opt-in registry composes with the workspace and the engine presents the selected camera before PNG publication', async (t) => {
  const { dir, world, host, base, invoke } = await setup(t)
  const calls: string[] = []
  const frames: Frame[] = []
  const bytes = encode(48, 24)
  const open: CaptureHost = ({ width, height }) => {
    calls.push('open')
    assert.deepEqual([width, height], [48, 24])
    return {
      resize(w, h) {
        calls.push('size')
        assert.deepEqual([w, h], [width, height])
      },
      prepare(w, data) {
        calls.push('prepare')
        assert.equal(w.name, world.name)
        assert.equal(data.terrain.indices.length, 18432 * 3)
        return {
          draw(frame) {
            calls.push('draw')
            frames.push(frame)
          },
          dispose() {
            calls.push('stage')
          },
        }
      },
      async capture(_stage, frame, restore, size) {
        calls.push('capture')
        assert.equal(size, undefined)
        assert.deepEqual(frame.pose, frames.at(-1)?.pose)
        assert.deepEqual(restore.pose, frame.pose)
        return bytes
      },
      dispose() {
        calls.push('release')
      },
    } satisfies Renderer
  }
  const extended = withCapture(base, open)
  assert.ok(!base.list().some((r) => r.operations.some((o) => o.verb === 'capture')))
  assert.ok(extended.resolve('inspect', 'viewport'))
  assert.ok(extended.resolve('query', 'camera'))
  assert.equal(extended.resolve('capture', 'viewport').op.effect, 'edit')
  const size = ['--width', '48', '--height', '24']
  const before = await readdir(dir)
  const emitted = await invoke(open, [...viewport, ...size, '--frame', '120', '--emit-command'])
  assert.equal(emitted.verb, 'capture')
  assert.deepEqual(calls, [])
  const planned = await invoke(open, [
    ...viewport,
    ...size,
    '--frame',
    '120',
    '--dry-run',
    '--read-only',
  ])
  const revision = await host.binaryFiles!.revision(bytes)
  assert.deepEqual(planned.value, {
    name: world.name,
    file: shot,
    frame: 120,
    time: 5,
    pose: cameraAt(world.camera, 5),
    quality: 'preview',
    viewport: { width: 48, height: 24 },
    width: 48,
    height: 24,
    bytes: bytes.byteLength,
    baseRevision: null,
    nextRevision: revision,
    applied: false,
  })
  assert.deepEqual(await readdir(dir), before)
  const expected = ['open', 'size', 'prepare', 'draw', 'capture', 'stage', 'release']
  assert.deepEqual(calls, expected)
  const applied = await invoke(open, [...camera, ...size])
  assert.deepEqual(applied.value, {
    ...planned.value,
    applied: true,
    bookmark: saved.id,
    frame: 36,
    time: 1.5,
    pose: new FlyCamera(saved as Bookmark).pose(),
  })
  assert.deepEqual(await readFile(join(dir, shot)), bytes)
  assert.deepEqual(calls, [...expected, ...expected])
  const pin = ['--expected-revision', revision]
  const again = await invoke(open, [...viewport, ...size, '--frame', '120', ...pin])
  assert.deepEqual(again.value, { ...planned.value, applied: true, baseRevision: revision })
  assert.deepEqual(calls, [...expected, ...expected, ...expected])
})

test('missing bookmarks, unsupported selectors, inaccessible outputs and stale writes never open the renderer', async (t) => {
  const { dir, invoke, host } = await setup(t)
  let opened = 0
  const never = () => {
    opened++
    return assert.fail('unexpected device')
  }
  for (const [args, code] of [
    [[...viewport, '--read-only'], 'permission.denied'],
    [[...viewport, '--width', '120'], 'input.required'],
    [[...viewport, '--height', '100'], 'input.required'],
    [[...viewport, '--quality', 'reference', '--height', '100', '--width', '120'], 'input.conflict'],
    [[...viewport, '--frame', '721'], 'camera.frame'],
    [camera.map((x) => (x === 'ridge' ? 'absent' : x)), 'bookmark.missing'],
    [viewport.map((x) => (x === shot ? '../outside.png' : x)), 'file.scope'],
    [viewport.map((x) => (x === shot ? 'shot.jpeg' : x)), 'schema.invalid'],
  ] as [string[], string][]) {
    const reply = await invoke(never, args, 1)
    assert.equal(reply.error.code, code, JSON.stringify(reply))
  }
  assert.equal(
    (await invoke(never, viewport, 1, { ...host, binaryFiles: undefined })).error.code,
    'storage.unavailable',
  )
  await writeFile(join(dir, shot), 'existing')
  for (const flags of [[], ['--expected-revision', 'stale', '--dry-run']])
    assert.equal((await invoke(never, [...viewport, ...flags], 1)).error.code, 'revision.conflict')
  assert.equal(opened, 0)
  assert.equal(await readFile(join(dir, shot), 'utf8'), 'existing')
})

test('a malformed readback, timeout, disposal fault or competing writer cannot publish frames', async (t) => {
  const { dir, invoke } = await setup(t)
  let closed = 0
  const device =
    (capture: NonNullable<Renderer['capture']>, fail = false): CaptureHost =>
    () => ({
      prepare() {
        return { draw() {}, dispose() {} }
      },
      resize() {},
      capture,
      dispose() {
        closed++
        if (fail) throw Error('release')
      },
    })
  const valid = encode(2, 2)
  const corrupt = Buffer.from(valid)
  corrupt[corrupt.length - 5] ^= 1
  for (const invalid of [valid.subarray(0, 20), corrupt, Buffer.from('not png')]) {
    const result = await invoke(
      device(async () => invalid),
      viewport,
      1,
    )
    assert.equal(result.error.code, 'capture.png')
  }
  const late = await invoke(
    device(async () => new Promise(() => {})),
    [...viewport, '--timeout', '350'],
    1,
  )
  assert.equal(late.error.code, 'task.timeout')
  assert.equal(
    (
      await invoke(
        device(async () => valid, true),
        viewport,
        1,
      )
    ).error.code,
    'task.release',
  )
  assert.ok(!(await readdir(dir)).includes(shot))
  const collision = await invoke(
    device(async () => {
      await writeFile(join(dir, shot), 'external')
      return valid
    }),
    viewport,
    1,
  )
  assert.equal(collision.error.code, 'revision.conflict')
  assert.equal(await readFile(join(dir, shot), 'utf8'), 'external')
  assert.equal(closed, 6)
})
test('discover capture targets without substituting workspace tools or acquiring devices', async (t) => {
  const { dir, host, base } = await setup(t)
  const registry = withCapture(base, () => assert.fail('device during completion'))
  const complete = async (...args: string[]) => {
    const result = await runCli(
      ['complete', '--project', dir, '--', ...args, ''],
      registry,
      'names',
      () => host,
    )
    assert.equal(result.code, 0, result.stderr)
    return result.stdout.trim()
  }
  assert.equal(await complete('capture', 'viewport'), 'main')
  assert.equal(await complete('capture', 'camera', '-f', file), 'ridge')
  assert.equal(await complete('capture', 'viewport', 'main', '-f', file, '--bookmark'), 'ridge')
  assert.equal(await complete('inspect', 'viewport'), '')
  assert.throws(() => withCapture(registry, () => assert.fail('duplicate device')), /capture-report/)
})
test('a renderer acquired after cancellation is released without a draw or a write', async (t) => {
  const { dir, host, invoke } = await setup(t)
  const stop = new AbortController()
  let finish!: (renderer: Renderer) => void
  const pending = new Promise<Renderer>((done) => {
    finish = done
  })
  const response = await invoke(
    () => {
      queueMicrotask(() => stop.abort())
      return pending
    },
    viewport,
    1,
    { ...host, signal: stop.signal },
  )
  assert.equal(response.error.code, 'task.cancelled')
  let releases = 0
  finish({
    resize() {
      assert.fail('resized')
    },
    prepare() {
      return assert.fail('prepared')
    },
    dispose() {
      releases++
    },
  })
  await new Promise<void>((done) => setImmediate(done))
  assert.equal(releases, 1)
  assert.ok(!(await readdir(dir)).includes(shot))
})
test('cancel after asynchronous hashing and before the binary store commits', async (t) => {
  const { dir, host, invoke } = await setup(t)
  const stop = new AbortController()
  const device: CaptureHost = () => ({
    prepare() {
      return { draw() {}, dispose() {} }
    },
    resize() {},
    async capture() {
      return encode(16, 16)
    },
    dispose() {},
  })
  const reply = await invoke(device, viewport, 1, {
    ...host,
    signal: stop.signal,
    binaryFiles: {
      ...host.binaryFiles!,
      async revision(bytes) {
        const hash = await host.binaryFiles!.revision(bytes)
        stop.abort()
        return hash
      },
      async commit() {
        assert.fail('late publication')
      },
    },
  })
  assert.equal(reply.error.code, 'command.cancelled')
  assert.ok(!(await readdir(dir)).includes(shot))
})
