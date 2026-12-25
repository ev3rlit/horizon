import assert from 'node:assert/strict'
import test from 'node:test'
import {
  audioGraph,
  bus,
  control,
  gain,
  looping,
  lowpass,
  mix,
  pan,
  sampleSource,
  speaker,
  compileAudioGraph,
  connectAudio,
  type AudioPort,
} from '../packages/engine/src/audio'
import { milliseconds, seconds } from '../packages/engine/src/chrono'
import { type Result, type SourcePath, errorSchema } from '../packages/engine/src/result'
import { normalized, quantity, range } from '../packages/engine/src/units'

type Clip = { key: string }
type Call = [string, ...Array<string | number>]
function device(fault: (call: Call) => boolean = () => false) {
  const calls: Call[] = []
  const record = (...call: Call) => {
    calls.push(call)
    if (fault(call)) throw Error('Device failed')
  }
  const param = (id: string) => ({
    value: 0,
    setValueAtTime(v: number, t: number) {
      record(id, 'set', v, t)
    },
    setTargetAtTime(v: number, t: number, tau: number) {
      record(id, 'target', v, t, tau)
    },
    cancelAndHoldAtTime(t: number) {
      record(id, 'hold', t)
    },
    linearRampToValueAtTime(v: number, t: number) {
      record(id, 'ramp', v, t)
    },
  })
  let count = 0
  function node(kind: string) {
    const id = kind + count++
    return {
      id,
      connect(next: unknown) {
        record(id, 'connect', (next as { id: string }).id)
      },
      disconnect() {
        record(id, 'disconnect')
      },
    }
  }
  const sources: ReturnType<typeof source>[] = []
  function source() {
    const n = node('source')
    return {
      ...n,
      buffer: null as Clip | null,
      loop: false,
      start(t: number) {
        record(n.id, 'start', t)
      },
      stop(t = 0) {
        record(n.id, 'stop', t)
      },
    }
  }
  const filters: ReturnType<typeof filter>[] = []
  function filter() {
    return { ...node('filter'), type: '', frequency: param('cutoff'), Q: param('resonance') }
  }
  const port = {
    currentTime: 2,
    sampleRate: 48000,
    destination: node('sink'),
    createGain() {
      const n = node('gain')
      return { ...n, gain: param(n.id) }
    },
    createBufferSource() {
      const n = source()
      sources.push(n)
      return n
    },
    createStereoPanner() {
      return { ...node('pan'), pan: param('pan') }
    },
    createBiquadFilter() {
      const n = filter()
      filters.push(n)
      return n
    },
  } satisfies AudioPort<Clip>
  return { port, calls, sources, filters, size: () => count - 1 }
}
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function failure(r: Result<unknown>, code: string, path?: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  if (path) assert.deepEqual(r.error.path, path)
  assert.deepEqual(errorSchema.parse(JSON.parse(JSON.stringify(r.error))), r.error)
  return r.error
}
const birds = { key: 'birds' }
const plan = compileAudioGraph(
  audioGraph(
    'Chorus',
    bus('echo', sampleSource('birds'), pan(-0.5)),
    bus('song', looping('birds'), lowpass(control('hz', range('Hz', 50, 12000), milliseconds(150)), -3)),
    bus(
      'sum',
      mix('song', 'echo'),
      gain(control('gain', normalized())),
      pan(control('side', range('ratio', -1, 1), milliseconds(90))),
    ),
    speaker('out', mix('sum'), 0.8, milliseconds(200), milliseconds(300)),
  ),
)
const sample = { hz: 7200, gain: 0.5, side: 0.2 }

test('each source has a playhead, shared input and distinct loop, routed through the declared sum', () => {
  const { port, calls, sources, filters, size } = device()
  const playback = value(connectAudio(plan, port, { birds }))
  assert.equal(playback.state, 'ready')
  assert.equal(size(), 8)
  assert.equal(sources.length, 2)
  for (const s of sources) assert.equal(s.buffer, birds)
  assert.deepEqual(sources.map((x) => x.loop).sort(), [false, true])
  assert.equal(filters[0].type, 'lowpass')
  assert.equal(filters[0].Q.value, -3)
  const edges = calls.filter((c) => c[1] === 'connect')
  const upstream = (id: string) => edges.filter((c) => c[2] === id).map((c) => c[0])
  const [out] = upstream(port.destination.id)
  const [stereo] = upstream(out)
  const [level] = upstream(stereo)
  const [sum] = upstream(level)
  assert.deepEqual(
    upstream(sum).map((id) => id.replace(/\d+/g, '')),
    ['filter', 'pan'],
  )
  assert.equal(edges.length, 8)
  value(playback.start(sample))
  assert.equal(playback.state, 'playing')
  assert.deepEqual(
    calls.slice(edges.length).filter((c) => c[1] !== 'start'),
    [
      ['cutoff', 'set', 7200, 2],
      [level, 'set', 0.5, 2],
      ['pan', 'set', 0.2, 2],
      [out, 'set', 0, 2],
      [out, 'ramp', 0.8, 2.2],
    ],
  )
  assert.deepEqual(
    calls.filter((c) => c[1] === 'start').map((c) => c[2]),
    [2, 2],
  )
  value(playback.update({ ...sample, gain: 0.4 }, 3))
  assert.deepEqual(calls.slice(-3), [
    ['cutoff', 'target', 7200, 3, 0.15],
    [level, 'set', 0.4, 3],
    ['pan', 'target', 0.2, 3, 0.09],
  ])
  value(playback.update(sample, 4, true))
  assert.deepEqual(
    calls.slice(-3).map((c) => c[1]),
    ['set', 'set', 'set'],
  )
  // Offline camera rails can end during the last scheduled control envelope.
  value(playback.fade(3.5))
  assert.equal(playback.state, 'fading')
  assert.deepEqual(calls.slice(-4, -2), [
    [out, 'hold', 3.5],
    [out, 'ramp', 0, 3.8],
  ])
  assert.deepEqual(
    calls.slice(-2).map((c) => c.slice(1)),
    [
      ['stop', 3.8],
      ['stop', 3.8],
    ],
  )
  value(playback.close())
  assert.equal(playback.state, 'closed')
  const total = calls.length
  value(playback.close())
  assert.equal(calls.length, total)
  assert.equal(calls.filter((c) => c[1] === 'disconnect').length, size())
  assert.ok(!calls.some((c) => c[0] === port.destination.id))
})

test('asset, sample rate and declared cutoff bounds fail before allocating a single node', () => {
  const { port, size } = device()
  const trap = Object.defineProperty({}, 'birds', {
    get() {
      assert.fail('asset getter')
    },
  })
  for (const assets of [{}, Object.create({ birds }), trap]) {
    const bus = plan.buses.find((b) => b.input.kind === 'sampleSource')!
    failure(connectAudio(plan, port, assets), 'audio.asset', [...bus.source, 'input', 'asset'])
  }
  port.sampleRate = 0
  failure(connectAudio(plan, port, { birds }), 'audio.sampleRate')
  port.sampleRate = 22050
  const path = plan.buses.find((b) => b.id === 'song')!.source
  const issue = failure(connectAudio(plan, port, { birds }), 'audio.frequency', [
    ...path,
    'stages',
    0,
    'value',
  ])
  assert.equal(issue.context.nyquist, 11025)
  const fixed = compileAudioGraph(
    audioGraph(
      'Cutoff',
      bus('air', looping('birds'), lowpass(quantity('Hz', 12000))),
      speaker('out', mix('air')),
    ),
  )
  failure(connectAudio(fixed, port, { birds }), 'audio.frequency')
  assert.equal(size(), 0)
})

test('an invalid transition, time or late control schedules nothing and can be corrected', () => {
  const { port, calls } = device()
  const play = value(connectAudio(plan, port, { birds }))
  let n = calls.length
  failure(play.update(sample), 'audio.state')
  failure(play.fade(), 'audio.state')
  failure(play.start({ ...sample, side: 2 }), 'audio.range', ['controls', 'side'])
  failure(play.start(sample, NaN), 'audio.time')
  assert.equal(calls.length, n)
  value(play.start(sample, 3))
  value(play.update(sample, 4))
  n = calls.length
  failure(play.start(sample, 4), 'audio.state')
  failure(play.update(sample, 3.99), 'audio.order')
  failure(play.fade(2), 'audio.order')
  failure(play.fade(3, seconds(0.00000001)), 'audio.duration')
  failure(play.update({ ...sample, side: Infinity }, 5), 'declaration.value')
  failure(play.update({ ...sample, side: -2 }, 5), 'audio.range')
  assert.equal(calls.length, n)
  value(play.fade(4, seconds(0)))
  n = calls.length
  failure(play.fade(4), 'audio.state')
  failure(play.update(sample, 4), 'audio.state')
  assert.equal(calls.length, n)
  value(play.close())
  failure(play.start(sample), 'audio.state')
})

test('partially acquired or scheduled resources unwind even if one disconnection throws', () => {
  for (const step of ['connect', 'start', 'target', 'hold', 'disconnect']) {
    let starts = 0
    const { port, calls, size } = device(([, op]) => {
      if (op === 'disconnect') return true
      if (op === 'start' && ++starts < 2) return false
      return op === step
    })
    const attached = connectAudio(plan, port, { birds })
    const result = () => {
      if (step === 'connect') return attached
      const play = value(attached)
      const start = play.start(sample)
      if (step === 'start') return start
      value(start)
      if (step === 'target') return play.update(sample, 3)
      if (step === 'hold') return play.fade(3)
      return play.close()
    }
    const issue = failure(result(), step === 'disconnect' ? 'audio.cleanup' : 'audio.device')
    assert.equal(issue.phase, 'effect')
    assert.ok(issue.cause)
    assert.equal(issue.context.cleanupFailures, size())
    assert.equal(calls.filter((c) => c[1] === 'disconnect').length, size())
    assert.equal(
      calls.filter((c) => c[1] === 'stop').length,
      step === 'connect' ? 0 : step === 'start' ? 1 : 2,
    )
    if (attached.ok) {
      assert.equal(attached.value.state, 'closed')
      const before = calls.length
      value(attached.value.close())
      assert.equal(calls.length, before)
    }
  }
})

test('a fault on each individual effect leaves no active node and preserves the originating operation', () => {
  function simulate(fault = -1) {
    let attempt = 0
    const { port, calls, size } = device(() => attempt++ === fault)
    const connection = connectAudio(plan, port, { birds })
    const operations: string[] = []
    const stamp = (name: string) => {
      while (operations.length < calls.length) operations.push(name)
    }
    stamp('connect')
    let issue
    if (!connection.ok) issue = connection.error
    else {
      const play = connection.value
      const steps = [
        ['start', () => play.start(sample)],
        ['update', () => play.update(sample, 3)],
        ['fade', () => play.fade(3.05)],
        ['close', () => play.close()],
      ] as const
      for (const [label, apply] of steps) {
        const r = apply()
        stamp(label)
        if (!r.ok) {
          issue = r.error
          break
        }
      }
      assert.equal(play.state, 'closed')
      value(play.close())
    }
    const disconnected = calls.filter((c) => c[1] === 'disconnect').map((c) => c[0])
    assert.equal(disconnected.length, size())
    assert.equal(new Set(disconnected).size, size())
    return { operations, issue }
  }
  const timeline = simulate()
  assert.equal(timeline.issue, undefined)
  for (const [index, op] of timeline.operations.entries()) {
    const { issue } = simulate(index)
    assert.ok(issue)
    assert.equal(issue.context.operation, op)
    assert.equal(issue.cause?.code, 'audio.host')
    assert.equal(issue.context.cleanupFailures, op === 'close' ? 1 : 0)
  }
})

test('the clock belongs to the host, invalid release types and settings must not reach it', () => {
  const { port, calls } = device()
  const play = value(connectAudio(plan, port, { birds }))
  value(play.start(sample, 0))
  const n = calls.length
  for (const invalid of [null, '1', true, {}, -1, NaN, Infinity, 86401]) {
    failure(play.fade(1, invalid as ReturnType<typeof seconds>), 'audio.duration')
  }
  failure(play.update(sample, 1, 'true' as unknown as boolean), 'audio.immediate')
  assert.equal(calls.length, n)
  Object.defineProperty(port, 'currentTime', {
    get() {
      throw new Error('unplugged')
    },
  })
  const issue = failure(play.update(sample), 'audio.device')
  assert.equal(issue.context.operation, 'update')
  assert.equal(issue.context.startedSources, 2)
  assert.equal(issue.cause?.message, 'unplugged')
  assert.equal(play.state, 'closed')
})
