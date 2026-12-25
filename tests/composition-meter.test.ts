import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileGame,
  frequency,
  game,
  ref,
  seconds,
  type Result,
} from '../packages/engine/src/composition'
import {
  audioMeter,
  compileMeter,
  compileMeterResult,
  rms,
  peak,
  meterSchema,
} from '../packages/engine/src/domains'
import { cadence } from '../packages/engine/src/signals'
import { declarationWriter, declarationReader } from '../packages/engine/src/authoring'

function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function error(input: Result<unknown>, code: string, path?: (string | number)[]) {
  if (input.ok) assert.fail(code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  if (path) assert.deepEqual(input.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(input.error)), input.error)
  return input.error
}
const mic = cadence('meter', frequency(2))
const source = audioMeter('Music', mic, rms())
const sample = compileMeter(source)
const channel = (...v: number[]) => Float32Array.from(v)
test('The level of a stereo window measures energy across channels. Opposite phases do not cancel', () => {
  const left = channel(1, -1, 0.5, -0.5, 0.25),
    right = channel(-1, 1, -0.5, 0.5, -0.25)
  const report = value(sample.read(4, left, right))
  assert.deepEqual(report, {
    frames: 5,
    pending: 1,
    inputs: [
      { at: 0.5, event: 'amplitudeSample', entity: 'Music', value: { level: 1 } },
      { at: 1, event: 'amplitudeSample', entity: 'Music', value: { level: 0.5 } },
    ],
  })
  assert.ok(Object.isFrozen(report.inputs[0].value))
  const power = value(sample.read(4, channel(1, 0), channel(0, 0)))
  assert.deepEqual(power.inputs[0].value, { level: 0.5 })
  const other = compileMeter(audioMeter('Peak', mic, peak()))
  assert.deepEqual(value(other.read(4, channel(-0.75, 0), channel(0.5, 0))).inputs[0].value, {
    level: 0.75,
  })
  const run = compileGame(game(sample.entity, other.entity)).create({ inputs: report.inputs })
  run.advanceTo(0.499999)
  assert.equal(run.read(ref('Music', 'amplitude')), 0)
  run.advanceTo(0.5)
  assert.equal(run.read(ref('Music', 'amplitude')), 1)
  run.advanceTo(1.5)
  assert.equal(run.read(ref('Music', 'amplitude')), 0.5)
  assert.equal(run.read(ref('Peak', 'amplitude')), 0)
  assert.equal(run.trySend('amplitudeSample', { level: 2 }).ok, false)
  assert.equal(run.read(ref('Music', 'amplitude')), 0.5)
  assert.deepEqual(sample.amplitude.source.clock, mic)
  assert.deepEqual(sample.amplitude.source.range, { unit: 'normalized', min: 0, max: 1 })
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    const loaded = declarationReader(meterSchema.parse)[format](text)
    const meter = compileMeter(loaded)
    assert.deepEqual(value(meter.read(4, left, right)), report)
  }
})
test('A rejected chunk cannot consume any frames or leak the valid windows before an error', () => {
  const live = value(sample.stream(4, 2))
  const first = value(live.push(channel(1), channel(-1)))
  assert.deepEqual(first, { inputs: [], frames: 1, pending: 1 })
  const bad = error(
    live.push(channel(1, 0.5, 0.5, 0), channel(-1, -0.5, -0.5, Number.NaN)),
    'audio.sample',
    ['channels', 1, 3],
  )
  assert.equal(bad.context.frame, 4)
  error(live.push(channel(1), channel(1, 0)), 'audio.length', ['channels', 1])
  error(live.push(channel(1)), 'audio.channels', ['channels'])
  error(live.push(channel(2), channel(0)), 'audio.sample', ['channels', 0, 0])
  const fresh = value(live.push(channel(1, 0.5, 0.5), channel(-1, -0.5, -0.5)))
  assert.deepEqual(fresh, value(sample.read(4, channel(1, 1, 0.5, 0.5), channel(-1, -1, -0.5, -0.5))))
  assert.deepEqual(value(live.push(channel(), channel())), { frames: 4, pending: 0, inputs: [] })
})
test('Independent absolute frame and tick boundaries agree at fractional rates and all chunk sizes', () => {
  let seed = 1
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (const [sampleRate, beats, window] of [
    [44100, 60, 1],
    [48000, 7, 1],
    [48000, 60000, 1001],
    [11025, 32, 0.33],
    [8000, 1000, 1],
  ]) {
    const meter = compileMeter(
      audioMeter('Music', cadence('meter', frequency(beats, seconds(window))), rms()),
    )
    const a = Float32Array.from({ length: sampleRate * 2 + 1 }, () => random() * 2 - 1)
    const b = Float32Array.from(a, () => random() * 2 - 1)
    const measured = value(meter.read(sampleRate, a, b))
    const stream = value(meter.stream(sampleRate, 2))
    const inputs = []
    for (let i = 0; i < a.length;) {
      const end = i + 1 + Math.floor(random() * 517)
      inputs.push(...value(stream.push(a.subarray(i, end), b.subarray(i, end))).inputs)
      i = end
    }
    assert.deepEqual(inputs, measured.inputs)
    const micros = Math.round(window * 1e6)
    const boundary = (i: number, rate: number) =>
      Number(
        (BigInt(i) * BigInt(micros) * BigInt(rate) * 2n + BigInt(beats) * 1000000n) /
          (2n * BigInt(beats) * 1000000n),
      )
    let start = 0
    for (const [i, input] of inputs.entries()) {
      const end = boundary(i + 1, sampleRate)
      assert.equal(input.at, boundary(i + 1, 1000000) / 1e6)
      let sum = 0
      for (let j = start; j < end; j++) sum += a[j] ** 2 + b[j] ** 2
      const expected = Math.sqrt(sum / (2 * (end - start)))
      assert.ok(Math.abs((input.value as { level: number }).level - expected) < 1e-12)
      start = end
    }
    assert.ok(boundary(inputs.length + 1, sampleRate) > a.length)
    assert.equal(measured.pending, a.length - start)
  }
})
test('Invalid analysis rates, layouts and oversized pages are error data before consuming any input', () => {
  error(sample.stream(0, 1), 'audio.rate', ['sampleRate'])
  error(sample.stream(1, 1), 'audio.resolution', ['sampleRate'])
  error(sample.stream(4, 0), 'audio.channels', ['channels'])
  error(sample.stream(4, 33), 'audio.channels', ['channels'])
  error(sample.read(8, [1] as unknown as Float32Array), 'audio.channel', ['channels', 0])
  error(compileMeterResult({ ...source, analysis: { kind: 'unknown' } }), 'schema.invalid', [
    'analysis',
    'kind',
  ])
  error(
    compileMeterResult(audioMeter('Audio', cadence('beat', frequency(2000)), rms())),
    'schedule.frequency',
    ['clock', 'trigger', 'count'],
  )
  const live = value(sample.stream(4, 1))
  error(live.push(new Float32Array(8194)), 'audio.capacity', ['channels'])
  const page = value(live.push(new Float32Array(8192)))
  assert.equal(page.inputs.length, 4096)
  assert.equal(page.inputs.at(-1)?.at, 2048)
  assert.equal(value(live.push(channel(1, 1))).inputs[0].at, 2048.5)
})
