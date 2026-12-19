import { z } from 'zod'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'

/** A ratio may exceed one. A normalized signal is a separate contract.
 * All scale factors are relative to the base unit of the same family. */
const scales = {
  normalized: ['normalized', 1],
  ratio: ['ratio', 1],
  m: ['length', 1],
  cm: ['length', 0.01],
  km: ['length', 1000],
  s: ['time', 1],
  ms: ['time', 0.001],
  kg: ['mass', 1],
  g: ['mass', 0.001],
  'm/s': ['speed', 1],
  'km/h': ['speed', 1 / 3.6],
  'm/s2': ['acceleration', 1],
  N: ['force', 1],
  Hz: ['frequency', 1],
  rad: ['angle', 1],
  deg: ['angle', Math.PI / 180],
} as const
export type Unit = keyof typeof scales
export const unitSchema = z.enum(Object.keys(scales) as [Unit, ...Unit[]])
export type Convertible<U extends Unit> = {
  [V in Unit]: (typeof scales)[V][0] extends (typeof scales)[U][0] ? V : never
}[Unit]

export function unitFault(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}

export function conversionFactor(from: Unit, to: Unit, path: SourcePath) {
  const [family, a] = scales[from],
    [other, b] = scales[to]
  if (other !== family) unitFault('unit.conversion', path, { from, to })
  return a / b
}

// Each row is one identity a × b = c, with both divisions and both
// multiplication orders derived from it for TypeScript and JSON.
const equations = [
  ['m/s', 's', 'm'],
  ['m/s2', 's', 'm/s'],
  ['m/s2', 'kg', 'N'],
  ['Hz', 's', 'ratio'],
] as const satisfies readonly (readonly [Unit, Unit, Unit])[]
type Product<T> = T extends readonly [infer A, infer B, infer C] ? [A, B, C] | [B, A, C] : never
type Scaled = { [U in Unit]: [U, 'ratio', U] | ['ratio', U, U] }[Unit]
type Products = Product<(typeof equations)[number]> | Scaled
type Division<T> = T extends [infer A, infer B, infer C] ? [C, B, A] : never
type Relations = { times: Products; per: Division<Products> }
export type Right<K extends keyof Relations, L extends Unit> = Extract<Relations[K], [L, Unit, Unit]>[1]
export type Output<K extends keyof Relations, L extends Unit, R extends Unit> = Extract<
  Relations[K],
  [L, R, Unit]
>[2]

const arithmetic = new Map<string, Unit>()
function register(a: Unit, b: Unit, c: Unit) {
  arithmetic.set('times:' + a + ':' + b, c)
  arithmetic.set('per:' + c + ':' + b, a)
}
for (const [a, b, c] of equations) {
  register(a, b, c)
  register(b, a, c)
}
for (const unit of unitSchema.options) {
  register(unit, 'ratio', unit)
  register('ratio', unit, unit)
}
export function resultUnit(kind: 'times' | 'per', left: Unit, right: Unit, path: SourcePath) {
  return (
    arithmetic.get(kind + ':' + left + ':' + right) ??
    unitFault('unit.operation', path, { kind, left, right })
  )
}
