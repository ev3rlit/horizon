import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as yieldEvent } from 'node:timers/promises'
import {
  audioGraph,
  bus,
  control,
  gain,
  looping,
  mix,
  speaker,
} from '../../../src/engine/audio/index.js'
import { normalized } from '../../../src/engine/units/index.js'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { offlineAudio, type OfflineAudioHost } from '../src/audio.js'
import { parseArgv, runCli } from '../src/cli.js'

const graph = audioGraph(
  'Grove',
  bus('air', looping('wind'), gain(control('level', normalized()))),
  speaker('out', mix('air')),
)
const argv = ['render', 'soundscape', '-f', 'graph.json', '--input', 'levels.json', '--frames', '128']
const permissions = ['read', 'filesystem', 'execute'] as const
function latch() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function inputs(other: Record<string, unknown> = {}): Environment {
  const data = new Map(Object.entries({ 'graph.json': graph, 'levels.json': { level: 0.25 }, ...other }))
  return {
    project: '.',
    permissions,
    read: async (file) => {
      assert.ok(data.has(file), file)
      return JSON.stringify(data.get(file))
    },
  }
}
function invoke(host: OfflineAudioHost<object>, env: Environment = inputs(), args = argv) {
  const registry = createRegistry(offlineAudio(host))
  return execute(parseArgv(args, registry, 'test').command, env, registry)
}
// Exercise failure injection only. The live browser suite uses native nodes and real buffers.
function fixture(
  events: string[],
  fail?: 'render' | 'release' | 'stop' | 'shape' | 'nan' | 'abort',
  abort?: AbortController,
): OfflineAudioHost<object> {
  return ({ frames, sampleRate, channels, assets }) => {
    events.push('open')
    assert.deepEqual(assets, ['wind'])
    const node = {
      connect() {},
      disconnect() {
        events.push('disconnect')
      },
    }
    const param = {
      value: 1,
      setValueAtTime() {},
      setTargetAtTime() {},
      cancelAndHoldAtTime() {},
      linearRampToValueAtTime() {},
    }
    return {
      context: {
        currentTime: 0,
        sampleRate,
        length: frames,
        destination: node,
        createGain: () => ({ ...node, gain: param }),
        createStereoPanner: () => assert.fail('pan'),
        createBiquadFilter: () => assert.fail('filter'),
        createBufferSource: () => ({
          ...node,
          buffer: null,
          loop: false,
          start: () => events.push('start'),
          stop() {
            events.push('stop')
            if (fail === 'stop') throw Error('stop')
          },
        }),
        async startRendering() {
          events.push('render')
          if (fail === 'render') throw Error('readback failed')
          if (fail === 'abort') {
            abort!.abort()
            return new Promise<never>(() => {})
          }
          return {
            numberOfChannels: channels,
            length: fail === 'shape' ? 1 : frames,
            sampleRate,
            getChannelData: () => new Float32Array(frames).fill(fail === 'nan' ? NaN : 0),
          }
        },
      },
      recordings: { wind: {} },
      release() {
        events.push('release')
        if (fail === 'release') throw Error('release')
      },
    }
  }
}
test('only the opt-in host can render, with permissions and all control values checked before acquisition', async () => {
  assert.equal(
    createRegistry()
      .list()
      .some((r) => r.kind === 'soundscape'),
    false,
  )
  const denied = await invoke(() => assert.fail('open'), {
    ...inputs(),
    permissions: ['read', 'filesystem'],
    read: async () => assert.fail('read'),
  })
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  for (const [args, files, file, source] of [
    [argv, { 'levels.json': { level: 2 } }, 'levels.json', ['level']],
    [
      [...argv, '--updates', 'updates.json'],
      { 'updates.json': [{ at: 0.1, controls: { level: 1.1 } }] },
      'updates.json',
      [0, 'controls', 'level'],
    ],
  ] as const) {
    const failed = await invoke(() => assert.fail('open'), inputs(files), [...args])
    assert.ok(!failed.ok)
    assert.equal(failed.error.code, 'audio.range')
    assert.equal(failed.locations?.[0].file, file)
    assert.deepEqual(failed.locations?.[0].source, source)
  }
  const registry = createRegistry(offlineAudio(() => assert.fail('open')))
  for (const options of [
    ['--fade-duration', '5ms'],
    ['--channels', '3'],
    ['--frames', '65537'],
  ]) {
    const call = await runCli(
      [
        ...argv.slice(0, -2),
        ...options,
        ...(options[0] === '--frames' ? [] : ['--frames', '128']),
        '--json',
      ],
      registry,
      'test',
      () => inputs(),
    )
    assert.equal(call.code, 1)
  }
})
test('close device nodes before releasing the host, including bad readback, faulting cleanup and cancellation', async () => {
  for (const [failure, code] of [
    ['render', 'audio.render'],
    ['shape', 'audio.buffer'],
    ['nan', 'audio.buffer'],
    ['release', 'task.release'],
    ['stop', 'task.release'],
    ['abort', 'task.cancelled'],
  ] as const) {
    const events: string[] = []
    const ac = new AbortController()
    const r = await invoke(fixture(events, failure, ac), { ...inputs(), signal: ac.signal })
    assert.ok(!r.ok)
    assert.equal(r.error.code, code, JSON.stringify(r))
    assert.equal(events.filter((e) => e === 'start').length, 1)
    assert.equal(events.filter((e) => e === 'render').length, 1)
    assert.equal(events.filter((e) => e === 'stop').length, 1)
    assert.ok(events.includes('disconnect'))
    assert.equal(events.at(-1), 'release')
  }
})
test('reject a decreasing schedule with the original update range and release resources once', async () => {
  const events: string[] = []
  const updates = [
    { at: 0.001, controls: { level: 1 }, immediate: true },
    { at: 0.0005, controls: { level: 0.2 } },
  ]
  const r = await invoke(fixture(events), inputs({ 'gusts.json': updates }), [
    ...argv,
    '--updates',
    'gusts.json',
  ])
  assert.ok(!r.ok)
  assert.equal(r.error.code, 'audio.order')
  assert.deepEqual(r.locations?.[0].source, [1, 'at'])
  assert.equal(r.locations?.[0].file, 'gusts.json')
  assert.equal(events.includes('render'), false)
  assert.equal(events.at(-1), 'release')
})
test('cancellation during acquisition releases the late resource without starting playback', async () => {
  const events: string[] = []
  const controller = new AbortController()
  const ready = latch()
  const hold = latch()
  const result = invoke(
    async (options) => {
      ready.resolve()
      await hold.promise
      return fixture(events)(options)
    },
    { ...inputs(), signal: controller.signal },
  )
  await ready.promise
  controller.abort()
  const failed = await result
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'task.cancelled')
  hold.resolve()
  await yieldEvent()
  assert.deepEqual(events, ['open', 'release'])
})
