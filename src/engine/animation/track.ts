import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { canonical } from '../interval.js'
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
  const raw = time * 1e6,
    tick = Math.round(raw)
  let code: string | undefined
  if (Math.abs(raw - tick) > Number.EPSILON * raw) code = 'animation.precision'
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
  return tick
}

function interpolate(a: number, b: number, t: number) {
  if (a === b || t === 0) return a
  if (t === 1) return b
  if (a === -b) return canonical((2 * t - 1) * b)
  const value = Math.sign(a) !== Math.sign(b) ? a * (1 - t) + b * t : a + (b - a) * t
  return canonical(Math.min(Math.max(a, b), Math.max(Math.min(a, b), value)))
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
    easing[i] = key.ease.kind === 'hold' ? 0 : key.ease.kind === 'linear' ? 1 : 2
  }
  function sample(time: number): number | Failure {
    let t = typeof time === 'number' ? Math.round(time * 1e6) : NaN
    if (!Number.isSafeInteger(t))
      return err(
        issue('animation.time', {
          kind: 'rejection',
          path: ['time'],
          context: Number.isFinite(time) ? { time } : {},
        }),
      )
    if (t <= 0) return values[0]
    let left = 0,
      right = times.length - 1
    if (t >= duration) {
      if (mode === 'once') return values[right]
      if (mode === 'loop') t %= duration
      else {
        t %= duration * 2
        if (t >= duration) t = duration * 2 - t
      }
    }
    if (t === duration) return values[right]
    while (right - left > 1) {
      const mid = (left + right) >>> 1
      if (t < times[mid]) right = mid
      else left = mid
    }
    if (!easing[left] || times[left] === t) return values[left]
    const u = (t - times[left]) / (times[right] - times[left])
    return interpolate(values[left], values[right], easing[left] === 1 ? u : u * u * (3 - 2 * u))
  }
  return { duration: keys[keys.length - 1].at, bounds: Object.freeze({ unit, min, max }), sample }
}

export type TrackPlan<U extends Unit = Unit> = Readonly<{
  ir: Track<U>
  duration: Seconds
  bounds: Range<U>
  read(time: number): Result<Quantity<U>>
}>
export function inspectTrack({ ir, duration, bounds }: TrackPlan) {
  return Object.freeze({ unit: ir.unit, mode: ir.mode, duration, keys: ir.keys.length, bounds })
}

export function compileTrack<U extends Unit>(input: Track<U>): TrackPlan<U>
export function compileTrack(input: unknown): TrackPlan
export function compileTrack(input: unknown): TrackPlan {
  checkTree(input)
  const ir = freeze(trackSchema.parse(input))
  const { duration, bounds, sample } = prepareTrack(ir)
  return Object.freeze({
    // References to evaluated units are safe only after every key was checked.
    ir: ir as Track,
    duration,
    bounds,
    read(time: number) {
      const n = sample(time)
      return typeof n === 'number' ? ok(Object.freeze(quantity(ir.unit, n))) : n
    },
  })
}
export function compileTrackResult<U extends Unit>(input: Track<U>): Result<TrackPlan<U>>
export function compileTrackResult(input: unknown): Result<TrackPlan>
export function compileTrackResult(input: unknown) {
  return attempt(() => compileTrack(input), 'compile', 'animation.invalid')
}
