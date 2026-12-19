import { z } from 'zod'
import type { SourcePath } from '../result.js'
import { unitSchema, unitFault, type Unit } from './catalog.js'

export const rangeSchema = z.strictObject({ unit: unitSchema, min: z.number(), max: z.number() })
export type Range<U extends Unit = Unit> = Readonly<{ unit: U; min: number; max: number }>
export function range(min: number, max: number): Range<'normalized'>
export function range<const U extends Unit>(unit: U, min: number, max: number): Range<U>
export function range(first: Unit | number, second: number, last?: number): Range {
  return typeof first === 'number'
    ? { unit: 'normalized', min: first, max: second }
    : { unit: first, min: second, max: last! }
}
export const normalized = () => range(0, 1)
export const accelerationRange = (min: number, max: number) => range('m/s2', min, max)

// JSON and YAML preserve zero without its arithmetic sign.
const canonical = (value: number) => (value === 0 ? 0 : value)

export function checkedValue(unit: Unit, value: number, path: SourcePath) {
  if (!Number.isFinite(value)) unitFault('math.nonFinite', path, { unit })
  if (unit === 'normalized' && (value < 0 || value > 1)) unitFault('unit.normalized', path, { value })
  return canonical(value)
}
export function checkRange(range: Range, path: SourcePath) {
  const { unit, min, max } = range
  checkedValue(unit, min, [...path, 'min'])
  checkedValue(unit, max, [...path, 'max'])
  if (min >= max || !Number.isFinite(max - min))
    unitFault('unit.range', [...path, 'max'], { min, max, unit })
}

export function checkUnit(actual: Unit, expected: Unit, path: SourcePath) {
  if (actual !== expected) unitFault('unit.mismatch', path, { actual, expected })
}
export function checkWithin(value: number, range: Range, path: SourcePath) {
  const { min, max, unit } = range
  if (value < min || value > max) unitFault('unit.outOfRange', path, { value, min, max, unit })
}
/** The endpoints are part of the public contract. Evaluating the slope
 * first could overflow even though both spans have a finite width. */
export function interpolate(value: number, from: Range, to: Range) {
  if (value === from.min) return canonical(to.min)
  if (value === from.max) return canonical(to.max)
  const fraction = (value - from.min) / (from.max - from.min)
  return canonical(Math.max(to.min, Math.min(to.max, to.min + fraction * (to.max - to.min))))
}
