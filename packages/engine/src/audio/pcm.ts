import { through } from '../chrono/ticks.js'
import {
  EngineFault,
  attempt,
  issue,
  type ErrorContext,
  type Result,
  type SourcePath,
} from '../result.js'
import { gainsAfter, type Transition } from './envelope.js'
import type { StemLayout } from './music.js'

export type PCM = Readonly<{ sampleRate: number; channels: readonly Float32Array[] }>
export const pcm = (sampleRate: number, ...channels: Float32Array[]): PCM => ({ sampleRate, channels })
export type OverloadPolicy = 'reject' | 'clip' | 'float'
export type MixReport = Readonly<{
  start: number
  frames: number
  peak: number
  overloads: number
  clipped: number
}>
export type MixInto = (
  start: number,
  sources: Readonly<Record<string, PCM>>,
  output: PCM,
  policy?: OverloadPolicy,
) => Result<MixReport>

function invalid(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path, context }))
}
function own(object: unknown, key: string | number) {
  if (typeof object !== 'object' || !object) return
  return Object.getOwnPropertyDescriptor(object, key)?.value as unknown
}

// Work with fixed views from the actual typed-array slots. Do not read an
// overridden .length or call a device-provided .set while publishing data.
function plane(value: unknown, path: SourcePath) {
  if (
    ArrayBuffer.isView(value) &&
    Reflect.get(Float32Array.prototype, Symbol.toStringTag, value) === 'Float32Array'
  ) {
    const buffer = Reflect.get(Float32Array.prototype, 'buffer', value)
    const length = Reflect.get(Float32Array.prototype, 'length', value)
    const start = Reflect.get(Float32Array.prototype, 'byteOffset', value)
    if (buffer instanceof ArrayBuffer && length > 0) return new Float32Array(buffer, start, length)
  }
  return invalid('audio.channel', path)
}
function overlap(a: Float32Array, b: Float32Array) {
  return (
    a.buffer === b.buffer &&
    a.byteOffset < b.byteOffset + b.byteLength &&
    b.byteOffset < a.byteOffset + a.byteLength
  )
}
type Format = { rate: number; count: number; frames: number }
function planes(
  block: unknown,
  path: SourcePath,
  format?: Format,
  destinations?: readonly Float32Array[],
) {
  const rate = own(block, 'sampleRate')
  if (
    typeof rate !== 'number' ||
    !Number.isSafeInteger(rate) ||
    rate < 1 ||
    rate > 1e6 ||
    (format && rate !== format.rate)
  )
    invalid('audio.rate', [...path, 'sampleRate'], format ? { expected: format.rate } : {})
  const rows = own(block, 'channels')
  const count = own(rows, 'length')
  const root = [...path, 'channels']
  if (
    !Array.isArray(rows) ||
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 32 ||
    (format && count !== format.count)
  )
    invalid('audio.channels', root, format ? { expected: format.count } : {})
  const channels: Float32Array[] = []
  for (let c = 0; c < count; c++) {
    const p = [...root, c]
    const data = plane(own(rows, c), p)
    const expected = format?.frames ?? channels[0]?.length
    if (expected && expected !== data.length) invalid('audio.length', p, { expected })
    if ((destinations ?? channels).some((target) => overlap(target, data))) invalid('audio.alias', p)
    channels.push(data)
  }
  return { channels, rate, count, frames: channels[0].length }
}

function samples(parts: readonly Transition[], rate: number) {
  const starts = new Float64Array(parts.length)
  const offsets = new Uint32Array(parts.length)
  for (const [i, part] of parts.entries()) {
    // The first sample on or after a key may lag it by less than one
    // frame. Split at whole seconds before multiplying by the sample rate.
    const sub = (part.tick % 1e6) * rate
    const first = Math.ceil(sub / 1e6)
    starts[i] = Math.floor(part.tick / 1e6) * rate + first
    offsets[i] = first * 1e6 - sub
  }
  return { starts, offsets, rate }
}

const maxBlock = 65536
export function mixer(stems: readonly StemLayout[], parts: readonly Transition[]): MixInto {
  const ids = new Set(stems.map((s) => s.id))
  let clock: ReturnType<typeof samples> | undefined
  const gains = new Float64Array(stems.length)
  let scratch = new Float32Array(0)
  let busy = false
  function render(
    start: number,
    sources: Readonly<Record<string, PCM>>,
    output: PCM,
    policy: OverloadPolicy,
  ) {
    if (policy !== 'reject' && policy !== 'clip' && policy !== 'float')
      invalid('audio.policy', ['policy'])
    const dest = planes(output, ['output'])
    const { rate, count, frames } = dest
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(start + frames) ||
      !Number.isSafeInteger(Math.ceil(((start + frames) / rate) * 1e6))
    )
      invalid('audio.frame', ['start'])
    if (frames > maxBlock) invalid('audio.capacity', ['output', 'channels', 0], { limit: maxBlock })
    if (!sources || typeof sources !== 'object' || Array.isArray(sources))
      invalid('audio.sources', ['sources'])
    for (const key of Object.keys(sources)) if (!ids.has(key)) invalid('audio.unknown', ['sources', key])
    const inputs = stems.map(({ id }) => {
      const block = own(sources, id)
      if (!block) invalid('audio.missing', ['sources', id])
      return planes(block, ['sources', id], dest, dest.channels).channels
    })
    if (!clock || clock.rate !== rate) clock = samples(parts, rate)
    const { starts, offsets } = clock
    let next = through(starts, start)
    let peak = 0,
      overloads = 0
    if (scratch.length < frames * count) scratch = new Float32Array(frames * count)
    for (let i = 0; i < frames; i++) {
      const frame = start + i
      while (next < starts.length && frame >= starts[next]) next++
      const head = next - 1
      const elapsed = head < 0 ? 0 : ((frame - starts[head]) * 1e6 + offsets[head]) / rate
      gainsAfter(parts[head], elapsed, gains)
      for (let c = 0; c < count; c++) {
        let sum = 0
        for (let s = 0; s < inputs.length; s++) {
          const x = inputs[s][c][i]
          if (!(x >= -1 && x <= 1))
            invalid('audio.sample', ['sources', stems[s].id, 'channels', c, i], { frame })
          sum += gains[s] * x
        }
        let sample = Math.fround(sum)
        const level = Math.abs(sample)
        peak = Math.max(peak, level)
        if (level > 1) {
          if (policy === 'reject')
            throw new EngineFault(
              issue('audio.overload', {
                kind: 'rejection',
                path: ['output', 'channels', c, i],
                context: { frame, sample },
              }),
            )
          overloads++
          if (policy === 'clip') sample = Math.sign(sample)
        }
        scratch[c * frames + i] = sample
      }
    }
    // All channels must still be available before writing the first one.
    for (let c = 0; c < count; c++)
      if (dest.channels[c].length !== frames) invalid('audio.channel', ['output', 'channels', c])
    for (let c = 0; c < count; c++) dest.channels[c].set(scratch.subarray(c * frames, (c + 1) * frames))
    return Object.freeze({ start, frames, peak, overloads, clipped: policy === 'clip' ? overloads : 0 })
  }
  return (start, sources, output, policy = 'reject') =>
    attempt(
      () => {
        if (busy) invalid('audio.reentrant', [])
        busy = true
        try {
          return render(start, sources, output, policy)
        } finally {
          busy = false
        }
      },
      'runtime',
      'audio.mix',
    )
}
