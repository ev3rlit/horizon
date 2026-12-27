import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Backend } from '../../../packages/rendering/src/device/webgl2/device'
import { fence, ordered } from './fences'
import { meter } from './meter'
import type { Encoder } from '@everlight/rendering/device'

function rig() {
  const log: string[] = []
  let value = 2000000
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 0,
    SIGNALED: 1,
    UNSIGNALED: 2,
    isContextLost: () => false,
    getExtension: () => ({ TIME_ELAPSED_EXT: 0, GPU_DISJOINT_EXT: 1, QUERY_COUNTER_BITS_EXT: 2 }),
    getQuery: () => 64,
    getParameter: () => false,
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    getQueryParameter: (_q: unknown, key: number) => (key === 3 ? true : value),
    createQuery: () => ({}),
    beginQuery: () => log.push('begin'),
    endQuery: () => log.push('end'),
    deleteQuery: () => log.push('free'),
    fenceSync: () => ({}),
    flush: () => log.push('flush'),
    getSyncParameter: () => 1,
    deleteSync: () => log.push('signalled'),
  }
  const backend = {
    language: 'glsl',
    gpu: gl,
    timing: () => null,
    assertAlive: () => {},
    reader: { poll: () => {} },
    flushReleases: () => {},
    timer: { begin: () => {}, end: () => {}, cancel: () => {} },
    begin: Backend.prototype.begin,
    verify: () => {},
    finish: () => {
      log.push('release')
      backend.session = null
    },
    session: null,
  }
  const device = backend as unknown as Backend
  const clock = meter(device, false, 2)
  function commands() {
    const encoder = device.begin(71)
    const state = encoder as unknown as {
      commands: { label: string; run(): void; fail?(): void }[]
      interrupted: boolean
    }
    for (const label of ['sky', 'cloud', 'present'])
      state.commands.push({
        label,
        run: () => {
          log.push(label)
        },
      })
    return { encoder, state }
  }
  return {
    clock,
    device,
    commands,
    log,
    set: (ns: number) => {
      value = ns
    },
  }
}
test('one live elapsed query spans every batch and closes before the final fence', async () => {
  const { clock, device, commands, log } = rig()
  clock.reset()
  commands().encoder.submit()
  assert.deepEqual(log, ['begin', 'sky', 'cloud', 'flush'])
  assert.throws(() => device.begin(72), /Pending/)
  await device.idle()
  const result = await clock.finish(3)
  assert.deepEqual(
    result.batches?.map((b) => b.labels),
    [['sky', 'cloud'], ['present']],
  )
  assert.deepEqual(log, [
    'begin',
    'sky',
    'cloud',
    'flush',
    'signalled',
    'present',
    'end',
    'flush',
    'signalled',
    'release',
    'free',
  ])
  assert.equal(result.gpu, 2)
  assert.deepEqual(result.submissions, [71])
  clock.close()
})
test('a retained capture runs the same schedule without queries and inflated times still fail', async () => {
  const { clock, device, commands, log, set } = rig()
  clock.reset(true)
  commands().encoder.submit()
  await device.idle()
  assert.deepEqual(log, [
    'sky',
    'cloud',
    'flush',
    'signalled',
    'present',
    'flush',
    'signalled',
    'release',
  ])
  set(3350001)
  clock.reset()
  commands().encoder.submit()
  await device.idle()
  const rejected = await clock.finish(3)
  assert.equal(rejected.missing, 'range')
  assert.equal(rejected.rawQueryMs, 3.350001)
  clock.close()
})
test('no split writes, measured readbacks or continued work after a failed fence', async () => {
  for (const why of ['interrupted', 'read', 'error']) {
    const { clock, device, commands, log } = rig()
    clock.reset()
    const { encoder, state } = commands()
    if (why === 'interrupted') state.interrupted = true
    if (why === 'read') state.commands[2].fail = () => log.push('reject')
    if (why === 'error') device.gpu.getSyncParameter = () => null
    encoder.submit()
    await assert.rejects(device.idle(), /uninterrupted|Unrecognized/)
    assert.ok(!log.includes('present'))
    assert.ok(log.includes('release'))
    if (why === 'read') assert.ok(log.includes('reject'))
    clock.close()
    assert.ok(log.includes('free'))
  }
})
test('fences fail closed without a complete device implementation', async () => {
  await assert.rejects(
    ordered(
      {} as Encoder,
      2,
      () => {},
      async () => {},
    ),
    /Missing fenced/,
  )
  const gl = { fenceSync: () => null } as unknown as WebGL2RenderingContext
  assert.throws(() => fence(gl), /Cannot insert/)
})

test('streamed host writes keep their own bytes and place between draws', async () => {
  const { clock, device, commands, log } = rig()
  clock.reset()
  const { encoder, state } = commands()
  const tape = encoder as unknown as {
    stagesUploads: boolean
    stageUpload(label: string, data: ArrayBufferView, apply: (bytes: Uint8Array) => void): void
  }
  assert.equal(tape.stagesUploads, true)
  const present = state.commands.pop()!
  const bytes = new Uint8Array([42, 1, 2, 13])
  tape.stageUpload('lod', bytes.subarray(1, 3), (value) => log.push('lod=' + value.join(',')))
  bytes.fill(0)
  state.commands.push(present)
  encoder.submit()
  await device.idle()
  const result = await clock.finish(3)
  assert.deepEqual(
    result.batches?.map((v) => v.labels),
    [
      ['sky', 'cloud'],
      ['lod upload', 'present'],
    ],
  )
  assert.deepEqual(log.slice(4, 7), ['signalled', 'lod=1,2', 'present'])
  clock.close()
})
