import { blendWithin } from '../interval.js'
import type { Unit } from '../units/catalog.js'

/** A time slice in first-clip order. Each column contains one scalar per stop. */
export type BlendPreview = Readonly<{
  unit: Unit
  stops: readonly number[]
  channels: readonly Readonly<{ id: string; unit: Unit; values: readonly number[] }>[]
}>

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

export function readProfile({ stops, channels }: BlendPreview, driver: number) {
  const i = lowerStop(stops, driver)
  const weight = weightAt(stops, i, driver)
  return channels.map(({ values }) =>
    weight === 0 ? values[i] : blendWithin(values[i], values[i + 1], weight),
  )
}
