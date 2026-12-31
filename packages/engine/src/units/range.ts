import * as z from 'zod'
import { canonical, finiteSpan } from '../interval.js'
import type { SourcePath } from '../result.js'
import { absoluteZero, isTemperature, unitSchema, unitFault, type Unit } from './catalog.js'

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

export function checkedValue(unit: Unit, value: number, path: SourcePath) {
  if (!Number.isFinite(value)) unitFault('math.nonFinite', path, { unit })
  if (isTemperature(unit) && value < absoluteZero(unit))
    unitFault('unit.absoluteZero', path, { unit, value, min: absoluteZero(unit) })
  if (unit === 'normalized' && (value < 0 || value > 1)) unitFault('unit.normalized', path, { value })
  return canonical(value)
}
export function checkRange(range: Range, path: SourcePath) {
  const { unit, min, max } = range
  checkedValue(unit, min, [...path, 'min'])
  checkedValue(unit, max, [...path, 'max'])
  if (!finiteSpan(range)) unitFault('unit.range', [...path, 'max'], { min, max, unit })
}

export function checkUnit(actual: Unit, expected: Unit, path: SourcePath) {
  if (actual !== expected) unitFault('unit.mismatch', path, { actual, expected })
}
export function checkWithin(value: number, range: Range, path: SourcePath) {
  const { min, max, unit } = range
  if (value < min || value > max) unitFault('unit.outOfRange', path, { value, min, max, unit })
}
