import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import {
  attempt,
  EngineFault,
  issue,
  type ErrorContext,
  type Result,
  type SourcePath,
} from '../result.js'
import { maxBatch } from '../composition/batch.js'
import { numberInput } from '../composition/argument.js'
import {
  bounds,
  component,
  cue,
  entity,
  event,
  field,
  payload,
  ref,
  set,
  when,
} from '../composition/dsl.js'
import { advanceFrequency, frequencyOf, type Frequency } from '../composition/frequency.js'
import { id, type Entity, type GameInput } from '../composition/schema.js'
import { microseconds } from '../chrono/units.js'
import { cadenceSchema, signal, type Cadence, type Signal } from '../signals/schema.js'
import { expose } from '../signals/ports.js'
import { normalized } from '../units/range.js'

export const meterSchema = z.strictObject({
  kind: z.literal('meter'),
  version: z.literal(1),
  id,
  clock: cadenceSchema,
  analysis: z.strictObject({ kind: z.enum(['rms', 'peak']) }),
})
export type Meter<C extends Cadence = Cadence> = z.infer<typeof meterSchema> & { clock: C }
export const rms = () => ({ kind: 'rms' }) as const
export const peak = () => ({ kind: 'peak' }) as const
export const audioMeter = <C extends Cadence>(
  id: string,
  clock: C,
  analysis: Meter['analysis'] = rms(),
): Meter<C> => ({
  kind: 'meter',
  version: 1,
  id,
  clock,
  analysis,
})

export type MeterPage = Readonly<{ inputs: GameInput[]; frames: number; pending: number }>
export type MeterStream = { push(...channels: Float32Array[]): Result<MeterPage> }
export type MeterPlan<C extends Cadence = Cadence> = Readonly<{
  ir: Meter<C>
  entity: Entity
  amplitude: Signal<'normalized', C>
  stream(sampleRate: number, channels: number): Result<MeterStream>
  read(sampleRate: number, ...channels: Float32Array[]): Result<MeterPage>
}>
const sample = 'amplitudeSample'
export function compileMeter<C extends Cadence>(source: Meter<C>): MeterPlan<C>
export function compileMeter(source: unknown): MeterPlan
export function compileMeter(source: unknown): MeterPlan {
  checkTree(source)
  const ir = freeze(meterSchema.parse(source))
  const rate = frequencyOf(ir.clock.trigger, ['clock', 'trigger'])
  const level = field('level', numberInput(0, 1))
  const amplitude = freeze(signal(ref(ir.id, 'amplitude'), normalized(), ir.clock))
  function stream(sampleRate: number, count: number) {
    return attempt(() => open(ir, rate, sampleRate, count), 'validation', 'audio.format')
  }
  return Object.freeze({
    ir,
    entity: expose(
      entity(
        ir.id,
        component('amplitude', 0, bounds(0, 1)),
        when(event(sample, level), set('amplitude', payload(level))),
      ),
      amplitude,
    ),
    amplitude,
    stream,
    read(sampleRate: number, ...channels: Float32Array[]) {
      const prepared = stream(sampleRate, channels.length)
      return prepared.ok ? prepared.value.push(...channels) : prepared
    },
  })
}
export function compileMeterResult<C extends Cadence>(source: Meter<C>): Result<MeterPlan<C>>
export function compileMeterResult(source: unknown): Result<MeterPlan>
export function compileMeterResult(source: unknown) {
  return attempt(() => compileMeter(source), 'compile', 'audio.invalid')
}

function invalid(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path, context }))
}

/** One stream owns only its counters and the accumulator. It retains no PCM
 * data. Time and frame boundaries round independently from the same origin. */
function open(ir: Meter, rate: Frequency, sampleRate: number, count: number): MeterStream {
  if (!Number.isSafeInteger(sampleRate) || sampleRate <= 0 || !Number.isSafeInteger(sampleRate * 86400))
    invalid('audio.rate', ['sampleRate'])
  if (!Number.isInteger(count) || count < 1 || count > 32) invalid('audio.channels', ['channels'])
  const span = BigInt(rate.window) * BigInt(sampleRate)
  const denominator = BigInt(rate.count) * 1000000n
  if (span < denominator) invalid('audio.resolution', ['sampleRate'], { sampleRate })
  const boundary = (i: number) => Number((BigInt(i) * span + denominator / 2n) / denominator)
  const power = ir.analysis.kind === 'rms'
  let state = { frames: 0, start: 0, stop: boundary(1), index: 0, acc: 0, due: 0, phase: rate.bias }

  function consume(channels: Float32Array[]) {
    if (channels.length !== count)
      invalid('audio.channels', ['channels'], { expected: count, actual: channels.length })
    for (let c = 0; c < count; c++) {
      if (!(channels[c] instanceof Float32Array)) invalid('audio.channel', ['channels', c])
      if (channels[c].length !== channels[0].length) invalid('audio.length', ['channels', c])
    }
    const end = state.frames + channels[0].length
    if (end > sampleRate * 86400) invalid('audio.duration', ['channels'])
    if (end >= boundary(state.index + maxBatch + 1))
      invalid('audio.capacity', ['channels'], { limit: maxBatch })
    // Work on a local cursor. A malformed sample may come after complete
    // windows. Either deliver the entire page or consume none of the block.
    const next = { ...state }
    const inputs: GameInput[] = []
    for (let frame = state.frames; frame < end; frame++) {
      const i = frame - state.frames
      for (let c = 0; c < count; c++) {
        const x = channels[c][i]
        if (!(x >= -1 && x <= 1)) invalid('audio.sample', ['channels', c, i], { frame })
        if (power) next.acc += x * x
        else next.acc = Math.max(next.acc, Math.abs(x))
      }
      if (frame + 1 !== next.stop) continue
      const level = power ? Math.sqrt(next.acc / ((next.stop - next.start) * count)) : next.acc
      advanceFrequency(next, rate)
      inputs.push(cue(microseconds(next.due), sample, { level }, ir.id))
      next.acc = 0
      next.start = next.stop
      next.index++
      next.stop = boundary(next.index + 1)
    }
    next.frames = end
    const page = freeze({ inputs, frames: end, pending: end - next.start })
    state = next
    return page
  }
  return Object.freeze({
    push: (...channels: Float32Array[]) => attempt(() => consume(channels), 'validation', 'audio.block'),
  })
}
