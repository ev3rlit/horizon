import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, err, issue, ok, type Result, type SourcePath } from '../result.js'
import type { Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Seconds } from '../composition/schema.js'
import { atStop, checkStop } from './blend.js'
import { lowerStop, weightAt, type BlendPreview } from './profile.js'
import {
  measureResult,
  measureSchema,
  unitSchema,
  range,
  quantity,
  type Measure,
  type Quantity,
  type Range,
  type Unit,
} from '../units/index.js'
import { checkUnit } from '../units/range.js'
import { blendTracks, type Clock, type Signal } from '../signals/schema.js'
import {
  clipSchema,
  prepareClip,
  type Clip,
  type Pose,
  type ClipPlan,
  type ClipSignals,
} from './clip.js'
import { readTick } from './track.js'

const stopSchema = z.strictObject({ kind: z.literal('blendAt'), at: measureSchema, clip: clipSchema })
export const blendTreeSchema = z.strictObject({
  kind: z.literal('blendTree'),
  version: z.literal(1),
  unit: unitSchema,
  stops: z.array(stopSchema).min(2).max(128),
})
export type BlendStop<U extends Unit = Unit, C extends Clip = Clip> = {
  kind: 'blendAt'
  at: Measure<U>
  clip: C
}
export type BlendTree<U extends Unit = Unit, C extends Clip = Clip> = {
  kind: 'blendTree'
  version: 1
  unit: U
  stops: BlendStop<U, C>[]
}
export const blendAt = <U extends Unit, C extends Clip>(at: Measure<U>, clip: C): BlendStop<U, C> => ({
  kind: 'blendAt',
  at,
  clip,
})
export function blendTree<U extends Unit, C extends Clip>(
  unit: U,
  first: BlendStop<NoInfer<U>, C>,
  ...others: Part<BlendStop<NoInfer<U>, NoInfer<C>>>[]
): BlendTree<U, C>
export function blendTree<U extends Unit, C extends Clip>(
  source: BlendTree<U, C>,
  ...others: Part<BlendStop<NoInfer<U>, NoInfer<C>>>[]
): BlendTree<U, C>
export function blendTree(source: Unit | BlendTree, ...more: Part<BlendStop>[]): BlendTree {
  return append(source, more.flat())
}
function append(source: Unit | BlendTree, more: BlendStop[]): BlendTree {
  return typeof source === 'string'
    ? { kind: 'blendTree', version: 1, unit: source, stops: more }
    : { ...source, stops: [...source.stops, ...more] }
}
export function blendTreeResult<U extends Unit, C extends Clip>(
  source: U | BlendTree<U, C> | Result<BlendTree<U, C>>,
  ...parts: ResultPart<BlendStop<NoInfer<U>, C>>[]
): Result<BlendTree<U, C>> {
  return withParts<Unit | BlendTree | BlendStop, BlendTree<U, C>>(
    [source, ...parts],
    ([base, ...rest]) =>
      blendTreeSchema.parse(append(base as Unit | BlendTree, rest as BlendStop[])) as BlendTree<U, C>,
  )
}

export type BlendPlan<U extends Unit = Unit, C extends Clip = Clip> = Readonly<{
  ir: BlendTree<U, C>
  stops: readonly number[]
  duration: Seconds
  bounds: ClipPlan<C>['bounds']
  read(time: number, driver: Measure<U>): Result<Pose<C>>
  preview(time: number): Result<BlendPreview>
  signals<T extends Clock>(time: Signal<'s', T>, driver: Signal<U, NoInfer<T>>): ClipSignals<C, T>
}>

function invalid(code: string, path: SourcePath, context: Record<string, string | number>): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}
function axis(measure: unknown, unit: Unit, path: SourcePath) {
  const result = measureResult(measure)
  if (!result.ok) throw new EngineFault({ ...result.error, path: [...path, ...result.error.path] })
  checkUnit(result.value.unit, unit, path)
  return result.value.value
}

export function compileBlendTree<U extends Unit, C extends Clip>(input: BlendTree<U, C>): BlendPlan<U, C>
export function compileBlendTree(input: unknown): BlendPlan
export function compileBlendTree(input: unknown): BlendPlan {
  checkTree(input)
  return prepareBlendTree(freeze(blendTreeSchema.parse(input))).plan
}

export function readDriver(expected: Unit, driver: Measure) {
  const checked = measureResult(driver)
  if (!checked.ok) return err({ ...checked.error, path: ['driver', ...checked.error.path] })
  const { unit, value } = checked.value
  if (unit !== expected)
    return err(
      issue('unit.mismatch', {
        kind: 'rejection',
        path: ['driver', 'unit'],
        context: { actual: unit, expected },
      }),
    )
  return value
}

export function prepareBlendTree(ir: z.output<typeof blendTreeSchema>, root: SourcePath = []) {
  const points: number[] = []
  const limits = new Map<string, Range>()
  const stops = ir.stops.map(({ at, clip }, index) => {
    const where = [...root, 'stops', index]
    const location = [...where, 'at']
    const point = axis(at, ir.unit, location)
    checkStop(points, point, location)
    points.push(point)
    const source = [...where, 'clip']
    const plan = prepareClip(clip, source)
    const path = [...source, 'channels']
    for (const [i, { id }] of clip.channels.entries()) {
      const original = limits.get(id)
      const current = plan.bounds[id]
      if (!original) {
        if (index > 0) invalid('animation.channelUnknown', [...path, i, 'id'], { id })
        limits.set(id, current)
      } else {
        checkUnit(current.unit, original.unit, [...path, i, 'track', 'unit'])
        limits.set(
          id,
          range(original.unit, Math.min(original.min, current.min), Math.max(original.max, current.max)),
        )
      }
    }
    for (const id of limits.keys()) {
      if (!Object.hasOwn(plan.bounds, id)) invalid('animation.channelMissing', path, { id })
    }
    return { duration: plan.duration, channels: new Map(plan.rows.map((row) => [row.id, row])) }
  })
  const duration = stops.reduce((t, s) => (s.duration > t ? s.duration : t), stops[0].duration)
  const bounds = freeze(Object.fromEntries(limits))
  // Rows are indexed by channel once. Every evaluation follows the first
  // clip's order even if later source clips were authored in another order.
  const columns = Array.from(limits, ([id, { unit }]) => ({
    id,
    unit,
    rows: stops.map((stop) => stop.channels.get(id)!),
  }))
  function read(time: number, driver: Measure): Result<Pose> {
    const tick = readTick(time)
    if (typeof tick !== 'number') return tick
    const x = readDriver(ir.unit, driver)
    if (typeof x !== 'number') return x
    const index = lowerStop(points, x)
    const weight = weightAt(points, index, x)
    const pose: Record<string, Quantity> = {}
    for (const column of columns) {
      const value = atStop(column.rows, index, weight, tick)
      pose[column.id] = Object.freeze(quantity(column.unit, value))
    }
    return ok(Object.freeze(pose))
  }
  function preview(time: number): Result<BlendPreview> {
    const tick = readTick(time)
    if (typeof tick !== 'number') return tick
    return ok(
      freeze({
        unit: ir.unit,
        stops: points,
        channels: columns.map(({ id, unit, rows }) => ({
          id,
          unit,
          values: rows.map((row) => row.sampleTick(tick)),
        })),
      }),
    )
  }
  function signals<T extends Clock>(time: Signal<'s', T>, driver: Signal<Unit, T>) {
    const values: Record<string, Signal<Unit, T>> = {}
    for (const { id, unit, rows } of columns) {
      values[id] = blendTracks(
        {
          driverUnit: ir.unit,
          unit,
          stops: rows.map(({ ir: track }, i) => ({ at: points[i], track })),
        },
        time,
        driver,
      )
    }
    return Object.freeze(values)
  }
  const plan = Object.freeze({
    ir: ir as BlendTree,
    stops: Object.freeze(points),
    duration,
    bounds,
    read,
    preview,
    signals,
  })
  return { plan, columns }
}
export function compileBlendTreeResult<U extends Unit, C extends Clip>(
  source: BlendTree<U, C>,
): Result<BlendPlan<U, C>>
export function compileBlendTreeResult(source: unknown): Result<BlendPlan>
export function compileBlendTreeResult(source: unknown) {
  return attempt(() => compileBlendTree(source), 'compile', 'animation.invalid')
}

export function inspectBlendTree({ ir, stops, duration, bounds }: BlendPlan) {
  return Object.freeze({ unit: ir.unit, stops, duration, bounds })
}
