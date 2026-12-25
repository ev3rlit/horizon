import assert from 'node:assert/strict'
import test from 'node:test'
import { seconds, type Result, type SourcePath } from '../packages/engine/src/composition'
import {
  music,
  stem,
  crossfade,
  onOutput,
  soundtrack,
  compileSoundtrack,
  pcm,
  type PCM,
} from '../packages/engine/src/audio'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const play = (start: number, length: number) =>
  compileSoundtrack(
    soundtrack(
      music('Storm', stem('air'), stem('rain'), onOutput('enter', crossfade('rain', seconds(length)))),
      { time: start, entity: 'Deck', rule: 'Deck.1', name: 'enter', value: 1 },
    ),
  )
const signal = (count: number, v: number) => new Float32Array(count).fill(v)

test('sample frames use the exact clock of the block, including late starts above the f64 integer product', (t) => {
  let count = 0,
    max = 0
  for (const rate of [8000, 11025, 44100, 48000, 96000, 192000, 384000]) {
    for (const tick of [1, 104167, 86399999941, 86400000000]) {
      for (const duration of [0, 1, 5, 35, 317, 1117, 50000]) {
        const plan = play(tick / 1e6, duration / 1e6)
        const onset = BigInt(tick) * BigInt(rate)
        const span = BigInt(duration) * BigInt(rate)
        const start = Math.max(0, Number(onset / 1000000n) - 5)
        const frames = Number(span / 1000000n) + 12
        const block = pcm(rate, signal(frames, 0), signal(frames, 0))
        const sources = {
          rain: pcm(rate, signal(frames, 0), signal(frames, 1)),
          air: pcm(rate, signal(frames, 1), signal(frames, 0)),
        }
        const report = value(plan.mixInto(start, sources, block))
        assert.equal(report.frames, frames)
        assert.equal(report.start, start)
        assert.equal(report.overloads, 0)
        for (let i = 0; i < frames; i++) {
          const dt = BigInt(start + i) * 1000000n - onset
          const progress = dt < 0n ? 0 : dt >= span ? 1 : Number(dt) / Number(span)
          const a = block.channels[0][i],
            b = block.channels[1][i]
          if (progress === 1) assert.equal(a, 0)
          if (!progress) assert.equal(b, 0)
          max = Math.max(
            max,
            Math.abs(a - Math.cos((progress * Math.PI) / 2)),
            Math.abs(b - Math.sin((progress * Math.PI) / 2)),
          )
          count++
        }
      }
    }
  }
  t.diagnostic(JSON.stringify({ count, max }))
  assert.ok(max < 3e-8)
})

test('a 44.1 kHz recording renders identically in one block, split blocks or shuffled reads', () => {
  const plan = play(0.000015, 0.500001)
  const rate = 44100
  const total = rate
  const air = Float32Array.from({ length: total }, (_, i) => Math.cos(i / 54) * 0.43)
  const rain = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 51) * 0.41)
  function render(start: number, frames: number) {
    const output = pcm(rate, signal(frames, NaN))
    const sources = {
      rain: pcm(rate, rain.subarray(start, start + frames)),
      air: pcm(rate, air.subarray(start, start + frames)),
    }
    value(plan.mixInto(start, sources, output))
    return output.channels[0]
  }
  const all = render(0, total)
  let at = 0
  for (let size = 1; at < total; size = 1 + ((size * 47) % 701)) {
    const n = Math.min(size, total - at)
    assert.deepEqual(render(at, n), all.slice(at, at + n))
    at += n
  }
  for (const i of [22050, 30123, 20111, 0, 4096, 9])
    assert.deepEqual(render(i, 127), all.slice(i, i + 127))
})

test('an overload is an explicit choice and no channel leaks on rejection or on a malformed last sample', () => {
  const rate = 48000
  const plan = play(0, 1)
  const output = pcm(rate, signal(64, 0.25), signal(64, -0.125))
  const before = structuredClone(output)
  const air = pcm(rate, signal(64, 0.5), signal(64, 0.5))
  const rain = pcm(rate, signal(64, -0.5), signal(64, 0.25))
  const inputs = { air, rain }
  rain.channels[1][63] = NaN
  fault(plan.mixInto(24000, inputs, output), 'audio.sample', ['sources', 'rain', 'channels', 1, 63])
  assert.deepEqual(output, before)
  rain.channels[1][63] = air.channels[1][63] = 1
  const error = fault(plan.mixInto(24000, inputs, output), 'audio.overload', [
    'output',
    'channels',
    1,
    63,
  ])
  assert.equal(error.context.frame, 24063)
  assert.deepEqual(output, before)
  const original = structuredClone(inputs)
  const hot = value(plan.mixInto(24000, inputs, output, 'float'))
  assert.equal(hot.overloads, 1)
  assert.equal(hot.clipped, 0)
  assert.ok(hot.peak > 1.4)
  assert.ok(output.channels[1][63] > 1.4)
  const limited = value(plan.mixInto(24000, inputs, output, 'clip'))
  assert.equal(limited.clipped, 1)
  assert.equal(limited.peak, hot.peak)
  assert.equal(output.channels[1][63], 1)
  air.channels[1][63] = rain.channels[1][63] = -1
  value(plan.mixInto(24000, inputs, output, 'clip'))
  assert.equal(output.channels[1][63], -1)
  const recovered = value(plan.mixInto(0, original, output, 'clip'))
  assert.ok(recovered.peak >= 1)
  assert.ok(output.channels[0][0] === 0.5)
})

test('channel layout, sample rate, buffer ownership and finite samples are checked even for a silent source', () => {
  const rate = 48000
  const plan = play(1, 1)
  const out = pcm(rate, signal(4, -0.75))
  const before = structuredClone(out)
  const air = pcm(rate, signal(4, 0.5))
  const rain = pcm(rate, signal(4, 0.375))
  const sources = { air, rain }
  fault(plan.mixInto(-1, sources, out), 'audio.frame', ['start'])
  fault(plan.mixInto(0.5, sources, out), 'audio.frame', ['start'])
  fault(plan.mixInto(Number.MAX_SAFE_INTEGER, sources, out), 'audio.frame', ['start'])
  fault(plan.mixInto(0, sources, pcm(0, ...out.channels)), 'audio.rate', ['output', 'sampleRate'])
  fault(plan.mixInto(0, { air }, out), 'audio.missing', ['sources', 'rain'])
  fault(plan.mixInto(0, { ...sources, snow: air }, out), 'audio.unknown', ['sources', 'snow'])
  fault(plan.mixInto(0, { air, rain: pcm(44100, ...rain.channels) }, out), 'audio.rate', [
    'sources',
    'rain',
    'sampleRate',
  ])
  fault(plan.mixInto(0, { air, rain: pcm(rate) }, out), 'audio.channels', [
    'sources',
    'rain',
    'channels',
  ])
  fault(plan.mixInto(0, { air, rain: pcm(rate, signal(5, 0)) }, out), 'audio.length', [
    'sources',
    'rain',
    'channels',
    0,
  ])
  fault(plan.mixInto(0, { air, rain: pcm(rate, signal(4, 1.5)) }, out), 'audio.sample', [
    'sources',
    'rain',
    'channels',
    0,
    0,
  ])
  const detached = signal(4, 0)
  structuredClone(detached, { transfer: [detached.buffer] })
  fault(plan.mixInto(0, { air, rain: pcm(rate, detached) }, out), 'audio.channel', [
    'sources',
    'rain',
    'channels',
    0,
  ])
  fault(
    plan.mixInto(0, { air, rain: pcm(rate, new Float32Array(new SharedArrayBuffer(16))) }, out),
    'audio.channel',
    ['sources', 'rain', 'channels', 0],
  )
  fault(plan.mixInto(0, sources, pcm(rate, out.channels[0], out.channels[0])), 'audio.alias', [
    'output',
    'channels',
    1,
  ])
  const storage = signal(11, 0)
  const shared = { air: pcm(rate, storage.subarray(0, 4)), rain: pcm(rate, storage.subarray(4, 8)) }
  fault(plan.mixInto(0, shared, pcm(rate, storage.subarray(7, 11))), 'audio.alias', [
    'sources',
    'rain',
    'channels',
    0,
  ])
  const bytes = signal(12, 0.5)
  value(
    plan.mixInto(
      0,
      { air: pcm(rate, bytes.subarray(0, 4)), rain: pcm(rate, bytes.subarray(4, 8)) },
      pcm(rate, bytes.subarray(8)),
    ),
  )
  assert.deepEqual(out, before)
})

test('mixing ignores prototype fields and never calls a device getter, even on the destination', () => {
  const plan = play(0.4, 0.1)
  const rate = 44100
  let calls = 0
  const plane = signal(4, 1)
  const air = pcm(rate, plane)
  const out = pcm(rate, signal(4, 0.5))
  const inherited = Object.create({ rain: air })
  inherited.air = air
  fault(plan.mixInto(0, inherited, out), 'audio.missing', ['sources', 'rain'])
  const bad = Object.defineProperty({ air }, 'rain', {
    enumerable: true,
    get() {
      calls++
      return air
    },
  })
  fault(plan.mixInto(0, bad, out), 'audio.missing', ['sources', 'rain'])
  const target = Object.defineProperty({ sampleRate: rate }, 'channels', {
    get() {
      calls++
      return out.channels
    },
  }) as PCM
  fault(plan.mixInto(0, { air, rain: air }, target), 'audio.channels', ['output', 'channels'])
  assert.deepEqual(out.channels[0], signal(4, 0.5))
  Object.defineProperty(plane, 'length', {
    get() {
      calls++
      return 0
    },
  })
  Object.defineProperty(out.channels[0], 'set', {
    value: () => {
      calls++
      throw Error('device')
    },
  })
  value(plan.mixInto(0, { air, rain: air }, out))
  assert.equal(calls, 0)
  assert.equal(out.channels[0][0], 1)
})

test('several game transitions between adjacent samples settle in source order at the next sound frame', () => {
  const plan = compileSoundtrack(
    soundtrack(
      music(
        'Pavilion',
        stem('bell'),
        stem('horn'),
        stem('drum'),
        onOutput('first', crossfade('horn', seconds(0.00002))),
        onOutput('second', crossfade('drum', seconds(0.00002))),
      ),
      { name: 'first', time: 0.000005, rule: 'Song', value: 1, entity: 'Band' },
      { name: 'second', time: 0.000015, rule: 'Song', value: 1, entity: 'Band' },
    ),
  )
  const rate = 40000
  const track = (slot: number) => pcm(rate, ...[0, 1, 2].map((i) => signal(4, Number(i === slot))))
  const sources = { bell: track(0), horn: track(1), drum: track(2) }
  const block = pcm(rate, signal(4, 0), signal(4, 0), signal(4, 0))
  value(plan.mixInto(0, sources, block))
  assert.deepEqual(
    block.channels.map((p) => p[0]),
    [1, 0, 0],
  )
  assert.deepEqual(
    block.channels.map((p) => p[1]),
    [0.5, 0.5, Math.fround(Math.SQRT1_2)],
  )
  assert.deepEqual(
    block.channels.map((p) => p[2]),
    [0, 0, 1],
  )
  assert.deepEqual(
    block.channels.map((p) => p[3]),
    [0, 0, 1],
  )
})

test('a page binds exact channel limits and cannot accept an unknown overload policy or a reentrant device', () => {
  const rate = 48000,
    plan = play(1, 1)
  const out = pcm(rate, signal(1, -0.5))
  const track = pcm(rate, signal(1, 0.5))
  const sources = { air: track, rain: track }
  // @ts-expect-error Untyped callers can still supply unrecognized policies.
  fault(plan.mixInto(0, sources, out, 'skip'), 'audio.policy', ['policy'])
  fault(plan.mixInto(0, sources, pcm(rate, signal(65537, 0))), 'audio.capacity', [
    'output',
    'channels',
    0,
  ])
  fault(
    plan.mixInto(0, sources, pcm(rate, ...Array.from({ length: 33 }, () => signal(1, 0)))),
    'audio.channels',
    ['output', 'channels'],
  )
  const proxy = new Proxy(sources, {
    ownKeys(target) {
      fault(plan.mixInto(0, sources, out), 'audio.reentrant', [])
      return Object.keys(target)
    },
  })
  value(plan.mixInto(0, proxy, out))
  assert.deepEqual(out.channels[0], signal(1, 0.5))
  assert.equal(value(plan.mixInto(0, sources, out)).frames, 1)
})
