import * as z from 'zod'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'

/** Family reference = value × scale + origin. Temperature points have a
 * physical lower bound, while changes are signed linear quantities. */
const scales = {
  normalized: ['normalized', 1],
  ratio: ['ratio', 1],
  m: ['length', 1],
  'm^2': ['area', 1],
  'm^3': ['volume', 1],
  'kg/m^3': ['massDensity', 1],
  'kg/s': ['massRate', 1],
  'kg/(m^2*s)': ['massFlux', 1],
  'm^2/kg': ['massExtinction', 1],
  '1/m': ['inverseLength', 1],
  'K/m': ['temperatureGradient', 1],
  J: ['energy', 1],
  W: ['power', 1],
  'J/kg': ['specificEnergy', 1],
  'J/K': ['heatCapacity', 1],
  'W/m^2': ['irradiance', 1],
  'W/(m^2*sr)': ['radiance', 1],
  lx: ['illuminance', 1],
  'cd/m^2': ['luminance', 1],
  mm: ['length', 0.001],
  in: ['length', 0.0254],
  cm: ['length', 0.01],
  km: ['length', 1000],
  s: ['time', 1],
  ms: ['time', 0.001],
  kg: ['mass', 1],
  g: ['mass', 0.001],
  // Keep the decimal relation to km/h instead of rounding 1 / 3.6 first.
  'm/s': ['speed', 3.6],
  'km/h': ['speed', 1],
  'm/s2': ['acceleration', 1],
  N: ['force', 1],
  'N*s': ['impulse', 1],
  'N*m': ['torque', 1],
  'kg*m^2': ['inertia', 1],
  'rad/s': ['angularSpeed', 1],
  'N*m*s': ['angularImpulse', 1],
  Hz: ['frequency', 1],
  rad: ['angle', 1],
  deg: ['angle', Math.PI / 180],
  K: ['temperature', 1, 0],
  degC: ['temperature', 1, 273.15],
  deltaK: ['temperatureDifference', 1],
} as const
export type Unit = keyof typeof scales
export const unitSchema = z.enum(Object.keys(scales) as [Unit, ...Unit[]])
export type Convertible<U extends Unit> = {
  [V in Unit]: (typeof scales)[V][0] extends (typeof scales)[U][0] ? V : never
}[Unit]

export function unitFault(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}

type Temperature = Convertible<'K'>
export type LinearUnit = Exclude<Unit, Temperature>
export function isTemperature(unit: Unit): unit is Temperature {
  return scales[unit][0] === 'temperature'
}
export function absoluteZero(unit: Temperature) {
  return unit === 'K' ? 0 : -scales[unit][2]
}

export function conversion(from: Unit, to: Unit, path: SourcePath) {
  const [family, a, origin = 0] = scales[from],
    [other, b, target = 0] = scales[to]
  if (other !== family) unitFault('unit.conversion', path, { from, to })
  const divide = a < b
  const scale = divide ? b / a : a / b
  const offset = (origin - target) / b
  const apply = (value: number) => (divide ? value / scale : value * scale) + offset
  return { scale, divide, offset, apply }
}

// Each row is one identity a × b = c, with both divisions and both
// multiplication orders derived from it for TypeScript and JSON.
const equations = [
  ['m', 'm', 'm^2'],
  ['m^2', 'm', 'm^3'],
  ['kg/m^3', 'm^3', 'kg'],
  ['kg/s', 's', 'kg'],
  ['kg/(m^2*s)', 'm^2', 'kg/s'],
  ['kg/m^3', 'm^2/kg', '1/m'],
  ['1/m', 'm', 'ratio'],
  ['K/m', 'm', 'deltaK'],
  ['W', 's', 'J'],
  ['J/kg', 'kg', 'J'],
  ['J/K', 'deltaK', 'J'],
  ['W/m^2', 'm^2', 'W'],
  ['m/s', 's', 'm'],
  ['m/s2', 's', 'm/s'],
  ['m/s2', 'kg', 'N'],
  ['N', 's', 'N*s'],
  ['kg', 'm/s', 'N*s'],
  ['N', 'm', 'N*m'],
  ['kg', 'm^2', 'kg*m^2'],
  ['rad/s', 's', 'rad'],
  ['N*m', 's', 'N*m*s'],
  ['kg*m^2', 'rad/s', 'N*m*s'],
  ['Hz', 's', 'ratio'],
] as const satisfies readonly (readonly [Unit, Unit, Unit])[]
type BothOrders<T> = T extends readonly [infer A, infer B, infer C] ? [A, B, C] | [B, A, C] : never
type Inverse<T> = T extends [infer A, infer B, infer C] ? [C, B, A] : never
type Products = BothOrders<
  (typeof equations)[number] | { [U in LinearUnit]: [U, 'ratio', U] }[LinearUnit]
>
type Sums = BothOrders<
  {
    [U in Unit]: [U, U extends Temperature ? 'deltaK' : U, U]
  }[Unit]
>
type Relations = { times: Products; per: Inverse<Products>; sum: Sums; difference: Inverse<Sums> }
export type Right<K extends keyof Relations, L extends Unit> = Extract<Relations[K], [L, Unit, Unit]>[1]
export type Output<K extends keyof Relations, L extends Unit, R extends Unit> = Extract<
  Relations[K],
  [L, R, Unit]
>[2]

const arithmetic = new Map<string, Unit>()
function register(op: 'sum' | 'times', a: Unit, b: Unit, c: Unit) {
  const inverse = op === 'sum' ? 'difference' : 'per'
  arithmetic.set(op + ':' + a + ':' + b, c)
  arithmetic.set(op + ':' + b + ':' + a, c)
  arithmetic.set(inverse + ':' + c + ':' + b, a)
  arithmetic.set(inverse + ':' + c + ':' + a, b)
}
for (const [a, b, c] of equations) register('times', a, b, c)
for (const unit of unitSchema.options) {
  register('sum', unit, isTemperature(unit) ? 'deltaK' : unit, unit)
  if (!isTemperature(unit)) register('times', unit, 'ratio', unit)
}
export function resultUnit(kind: keyof Relations, left: Unit, right: Unit, path: SourcePath) {
  const output = arithmetic.get(kind + ':' + left + ':' + right)
  if (output) return output
  if (kind === 'sum' && isTemperature(left)) {
    if (isTemperature(right)) unitFault('unit.operation', path, { kind, left, right })
    unitFault('unit.mismatch', path, { actual: right, expected: 'deltaK' })
  }
  if (kind === 'sum' || (kind === 'difference' && !(left === 'deltaK' && isTemperature(right))))
    unitFault('unit.mismatch', path, { actual: right, expected: left })
  return unitFault('unit.operation', path, { kind, left, right })
}
