import * as z from 'zod'
import { exactTicks } from '../chrono/ticks.js'
import { checkTree, freeze } from '../declarations.js'
import { readCurve, easingCode, type TrackPreview } from './curve.js'
import {
  attempt,
  EngineFault,
  err,
  issue,
  ok,
  type Failure,
  type Result,
  type SourcePath,
} from '../result.js'
import { timeUnit, type Seconds } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import {
  measureResult,
  measureSchema,
  quantity,
  unitSchema,
  type Unit,
  type Quantity,
  type Measure,
  type Range,
} from '../units/index.js'
import { checkUnit } from '../units/range.js'

const easeSchema = z.strictObject({ kind: z.enum(['linear', 'hold', 'smoothStep']) })
const keyframeSchema = z.strictObject({
  kind: z.literal('keyframe'),
  at: timeUnit,
  value: measureSchema,
  ease: easeSchema,
})
export const trackSchema = z.strictObject({
  kind: z.literal('track'),
  version: z.literal(1),
  unit: unitSchema,
  mode: z.enum(['once', 'loop', 'pingPong']),
  keys: z.array(keyframeSchema).min(2).max(4096),
})
type Data = z.infer<typeof trackSchema>
type Ease = z.infer<typeof easeSchema>
export type Keyframe<U extends Unit = Unit> = Omit<z.infer<typeof keyframeSchema>, 'value'> & {
  value: Measure<U>
}
export type Track<U extends Unit = Unit> = Omit<Data, 'unit' | 'keys'> & { unit: U; keys: Keyframe<U>[] }

export const linear = (): Ease => ({ kind: 'linear' })
export const hold = (): Ease => ({ kind: 'hold' })
export const smoothStep = (): Ease => ({ kind: 'smoothStep' })
/** The easing curve belongs to the interval leaving this key. */
export const keyframe = <U extends Unit>(
  at: Seconds,
  value: Measure<U>,
  ease: Ease = linear(),
): Keyframe<U> => ({
  kind: 'keyframe',
  at,
  value,
  ease,
})
export function track<U extends Unit>(
  base: U | Track<U>,
  ...keys: Part<Keyframe<NoInfer<U>>>[]
): Track<U> {
  return typeof base === 'string'
    ? { kind: 'track', version: 1, unit: base, mode: 'once', keys: keys.flat() }
    : { ...base, keys: [...base.keys, ...keys.flat()] }
}
export function trackResult<U extends Unit>(
  base: U | Track<U> | Result<Track<U>>,
  ...parts: ResultPart<Keyframe<NoInfer<U>>>[]
) {
  return withParts<U | Track<U> | Keyframe<U>, Track<U>>([base, ...parts], ([first, ...keys]) => {
    const doc = track(first as U | Track<U>, keys as Keyframe<U>[])
    return trackSchema.parse(doc) as Track<U>
  })
}
export const loop = <U extends Unit>(source: Track<U>): Track<U> => ({ ...source, mode: 'loop' })
export const pingPong = <U extends Unit>(source: Track<U>): Track<U> => ({ ...source, mode: 'pingPong' })
export const once = <U extends Unit>(source: Track<U>): Track<U> => ({ ...source, mode: 'once' })

function frameTick(time: number, index: number, previous: number, path: SourcePath) {
  const tick = exactTicks(time)
  let code: string | undefined
  if (tick === undefined) code = 'animation.precision'
  else if (index === 0 && tick !== 0) code = 'animation.origin'
  else if (index > 0 && tick <= previous) code = 'animation.order'
  if (code)
    throw new EngineFault(
      issue(code, {
        phase: 'compile',
        path: [...path, 'keys', index, 'at'],
        context: { time, previous: previous / 1e6 },
      }),
    )
  return tick!
}

export function animationTick(time: number) {
  const tick = typeof time === 'number' ? Math.round(time * 1e6) : NaN
  return Number.isSafeInteger(tick) ? tick : undefined
}

export function readTick(time: number): number | Failure {
  return (
    animationTick(time) ??
    err(
      issue('animation.time', {
        kind: 'rejection',
        path: ['time'],
        context: Number.isFinite(time) ? { time } : {},
      }),
    )
  )
}

/** Resolve measures once. Sampling uses only the integer clock and dense
 * per-property columns. No cursor or direction survives between queries. */
export function prepareTrack(data: Data, path: SourcePath = []) {
  const { keys, unit, mode } = data
  const times = new Float64Array(keys.length),
    values = new Float64Array(keys.length),
    easing = new Uint8Array(keys.length)
  let min = Infinity,
    max = -Infinity,
    duration = 0
  for (const [i, key] of keys.entries()) {
    times[i] = duration = frameTick(key.at, i, duration, path)
    const at = [...path, 'keys', i, 'value']
    const v = measureResult(key.value)
    if (!v.ok) throw new EngineFault({ ...v.error, path: [...at, ...v.error.path] })
    checkUnit(v.value.unit, unit, at)
    const n = v.value.value
    min = Math.min(n, min)
    max = Math.max(n, max)
    values[i] = n
    easing[i] = easingCode[key.ease.kind]
  }
  const columns = { ticks: times, values, easing }
  function locate(t: number) {
    if (t <= 0) return 0
    if (t < duration) return t
    if (mode === 'once') return duration
    if (mode === 'loop') return t % duration
    t %= duration * 2
    return t >= duration ? duration * 2 - t : t
  }
  function sampleTick(tick: number) {
    return readCurve(columns, locate(tick))
  }
  function sample(time: number) {
    const tick = readTick(time)
    return typeof tick === 'number' ? sampleTick(tick) : tick
  }
  function preview(time: number): Result<TrackPreview> {
    const tick = readTick(time)
    if (typeof tick !== 'number') return tick
    const t = locate(tick)
    return ok(
      Object.freeze({
        position: t / 1e6,
        value: readCurve(columns, t),
        ticks: Object.freeze(Array.from(times)),
        values: Object.freeze(Array.from(values)),
        easing: Object.freeze(Array.from(easing)),
      }),
    )
  }
  return {
    // References to evaluated units are safe only after every key was checked.
    ir: data as Track,
    duration: keys[keys.length - 1].at,
    bounds: Object.freeze({ unit, min, max }),
    sample,
    sampleTick,
    preview,
  }
}

export type TrackPlan<U extends Unit = Unit> = Readonly<{
  ir: Track<U>
  duration: Seconds
  bounds: Range<U>
  read(time: number): Result<Quantity<U>>
  preview(time: number): Result<TrackPreview>
}>
export function inspectTrack({ ir, duration, bounds }: TrackPlan) {
  return Object.freeze({ unit: ir.unit, mode: ir.mode, duration, keys: ir.keys.length, bounds })
}

export function compileTrack<U extends Unit>(input: Track<U>): TrackPlan<U>
export function compileTrack(input: unknown): TrackPlan
export function compileTrack(input: unknown): TrackPlan {
  checkTree(input)
  const ir = freeze(trackSchema.parse(input))
  const parts = prepareTrack(ir)
  return Object.freeze({
    ir: parts.ir,
    duration: parts.duration,
    bounds: parts.bounds,
    preview: parts.preview,
    read(time: number) {
      const n = parts.sample(time)
      return typeof n === 'number' ? ok(Object.freeze(quantity(ir.unit, n))) : n
    },
  })
}
export function compileTrackResult<U extends Unit>(input: Track<U>): Result<TrackPlan<U>>
export function compileTrackResult(input: unknown): Result<TrackPlan>
export function compileTrackResult(input: unknown) {
  return attempt(() => compileTrack(input), 'compile', 'animation.invalid')
}
