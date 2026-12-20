import { z } from 'zod'
import { blendWithin } from '../interval.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { unitSchema, type Unit } from '../units/catalog.js'
import { checkedValue, checkUnit } from '../units/range.js'
import { prepareTrack, readTick, trackSchema, type Track } from './track.js'

/** Serialized projection of the one channel requested by an inlet. */
export const blendChannelSchema = z.strictObject({
  driverUnit: unitSchema,
  unit: unitSchema,
  stops: z
    .array(z.strictObject({ at: z.number(), track: trackSchema }))
    .min(2)
    .max(128),
})
export type BlendChannel<U extends Unit = Unit, D extends Unit = Unit> = {
  unit: U
  driverUnit: D
  stops: { at: number; track: Track<U> }[]
}
export function checkStop(points: readonly number[], value: number, path: SourcePath) {
  const previous = points.at(-1)
  if (previous === undefined) return
  if (value <= previous || !Number.isFinite(value - previous)) {
    throw new EngineFault(
      issue(value <= previous ? 'animation.stopOrder' : 'unit.range', {
        phase: 'compile',
        path,
        context: { previous, value },
      }),
    )
  }
}

/** Index and fraction are shared by all pose components. At or outside
 * the terminal positions we sample only the selected clip. */
export function lowerStop(points: readonly number[], x: number) {
  let lo = 0,
    hi = points.length - 1
  if (x <= points[0]) return 0
  if (x >= points[hi]) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (x < points[mid]) hi = mid
    else lo = mid
  }
  return lo
}
export function weightAt(points: readonly number[], index: number, x: number) {
  if (x <= points[index] || index === points.length - 1) return 0
  return (x - points[index]) / (points[index + 1] - points[index])
}
type Curve = { sampleTick(tick: number): number }
export function atStop(tracks: readonly Curve[], index: number, weight: number, tick: number) {
  const first = tracks[index].sampleTick(tick)
  return weight === 0 ? first : blendWithin(first, tracks[index + 1].sampleTick(tick), weight)
}

export function prepareBlendChannel(data: z.output<typeof blendChannelSchema>, path: SourcePath = []) {
  const points: number[] = []
  const { driverUnit, unit } = data
  let min = Infinity,
    max = -Infinity
  const tracks = data.stops.map(({ at, track }, i) => {
    const base = [...path, 'stops', i]
    const where = [...base, 'at']
    checkedValue(driverUnit, at, where)
    checkStop(points, at, where)
    points.push(at)
    checkUnit(track.unit, unit, [...base, 'track', 'unit'])
    const prepared = prepareTrack(track, [...base, 'track'])
    min = Math.min(min, prepared.bounds.min)
    max = Math.max(max, prepared.bounds.max)
    return prepared
  })
  function sample(time: number, driver: number) {
    const tick = readTick(time)
    if (typeof tick !== 'number') return tick
    const index = lowerStop(points, driver)
    return atStop(tracks, index, weightAt(points, index, driver), tick)
  }
  return { bounds: { unit, min, max }, sample }
}
