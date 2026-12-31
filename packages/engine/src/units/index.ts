/**
 * Quantities with units: distances, times, temperatures and speeds, with checked conversion and
 * arithmetic.
 * @module
 */
import * as z from 'zod'
import { freeze, walkData } from '../declarations.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import type { Seconds } from '../composition/schema.js'
import {
  conversion,
  resultUnit,
  unitFault,
  unitSchema,
  type Unit,
  type Convertible,
  type Output,
  type Right,
} from './catalog.js'
import { checkRange, checkedValue, checkUnit, checkWithin, rangeSchema, type Range } from './range.js'
import { interpolateRange } from '../interval.js'
import {
  readSample,
  sampleSchema,
  type Field,
  type Point,
  type Sample,
  type Space,
} from '../field/scalar.js'
import type { Meters } from './meters.js'
export { meters, type Meters } from './meters.js'
export { unitSchema, type Unit, type Convertible } from './catalog.js'
export { range, normalized, accelerationRange, rangeSchema, type Range } from './range.js'

export const quantitySchema = z.strictObject({
  kind: z.literal('quantity'),
  unit: unitSchema,
  value: z.number(),
})
export type Quantity<U extends Unit = Unit> = Readonly<{ kind: 'quantity'; unit: U; value: number }>
type Operation =
  | Sample
  | { kind: 'sum' | 'difference' | 'times' | 'per'; left: MeasureNode; right: MeasureNode }
  | { kind: 'convert'; source: MeasureNode; to: Unit }
  | { kind: 'remap'; source: MeasureNode; from: Range; to: Range }
export type MeasureNode = Quantity | Operation

/** The inferred unit never enters the declaration. Recompute it from
 * validated operands when a document crosses a process boundary. */
declare const evaluated: unique symbol
export type Measure<U extends Unit = Unit> =
  Quantity<U> | (Readonly<Operation> & { readonly [evaluated]: U })
const binaryKinds = z.enum(['sum', 'difference', 'times', 'per'])
export const measureKindSchema = z.enum([
  'quantity',
  ...binaryKinds.options,
  'convert',
  'remap',
  'sample',
])
export const measureSchema: z.ZodType<MeasureNode, MeasureNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    quantitySchema,
    sampleSchema,
    z.strictObject({
      kind: binaryKinds,
      left: measureSchema,
      right: measureSchema,
    }),
    z.strictObject({ kind: z.literal('convert'), source: measureSchema, to: unitSchema }),
    z.strictObject({
      kind: z.literal('remap'),
      source: measureSchema,
      from: rangeSchema,
      to: rangeSchema,
    }),
  ]),
)

export const quantity = <U extends Unit>(unit: U, value: number): Quantity<U> => ({
  kind: 'quantity',
  unit,
  value,
})
export const distance = (value: Meters) => quantity('m', value)
export const elapsed = (value: Seconds) => quantity('s', value)
export const celsius = (value: number) => quantity('degC', value)
export const kelvin = (value: number) => quantity('K', value)
export const temperatureDelta = (value: number) => quantity('deltaK', value)

function operation<U extends Unit>(node: Operation): Measure<U> {
  return node as Readonly<Operation> & { readonly [evaluated]: U }
}

export const sample = <S extends Space, U extends Unit>(field: Field<S, U>, at: Point<NoInfer<S>>) =>
  operation<U>({ kind: 'sample', field, at })

export const sum = <L extends Unit, R extends Right<'sum', NoInfer<L>>>(
  left: Measure<L>,
  right: Measure<R>,
) => operation<Output<'sum', L, R>>({ kind: 'sum', left, right })
export const difference = <L extends Unit, R extends Right<'difference', NoInfer<L>>>(
  left: Measure<L>,
  right: Measure<R>,
) => operation<Output<'difference', L, R>>({ kind: 'difference', left, right })
export const times = <L extends Unit, R extends Right<'times', NoInfer<L>>>(
  left: Measure<L>,
  right: Measure<R>,
) => operation<Output<'times', L, R>>({ kind: 'times', left, right })
export const per = <L extends Unit, R extends Right<'per', NoInfer<L>>>(
  left: Measure<L>,
  right: Measure<R>,
) => operation<Output<'per', L, R>>({ kind: 'per', left, right })
export const convert = <U extends Unit, V extends Convertible<NoInfer<U>>>(source: Measure<U>, to: V) =>
  operation<V>({ kind: 'convert', source, to })
export const remap = <U extends Unit, V extends Unit>(
  source: Measure<U>,
  from: Range<NoInfer<U>>,
  to: Range<V>,
) => operation<V>({ kind: 'remap', source, from, to })

function reduce(node: MeasureNode, path: SourcePath): Quantity {
  if (node.kind === 'sample') return quantity(node.field.unit, readSample(node, path))
  if (node.kind === 'quantity') {
    return quantity(node.unit, checkedValue(node.unit, node.value, [...path, 'value']))
  }
  if (node.kind === 'convert') {
    const input = reduce(node.source, [...path, 'source'])
    const n = conversion(input.unit, node.to, [...path, 'to']).apply(input.value)
    return quantity(node.to, checkedValue(node.to, n, path))
  }
  if (node.kind === 'remap') {
    const input = reduce(node.source, [...path, 'source'])
    checkRange(node.from, [...path, 'from'])
    checkRange(node.to, [...path, 'to'])
    checkUnit(node.from.unit, input.unit, [...path, 'from', 'unit'])
    checkWithin(input.value, node.from, [...path, 'source'])
    return quantity(node.to.unit, interpolateRange(input.value, node.from, node.to))
  }
  const left = reduce(node.left, [...path, 'left'])
  const rightPath = [...path, 'right']
  const right = reduce(node.right, rightPath)
  const unit = resultUnit(node.kind, left.unit, right.unit, rightPath)
  if (node.kind === 'sum' || node.kind === 'difference') {
    const n = node.kind === 'sum' ? left.value + right.value : left.value - right.value
    return quantity(unit, checkedValue(unit, n, path))
  }
  if (node.kind === 'per' && right.value === 0) unitFault('math.divideByZero', rightPath)
  const n = node.kind === 'per' ? left.value / right.value : left.value * right.value
  return quantity(unit, checkedValue(unit, n, path))
}

export function measureResult<U extends Unit>(input: Measure<U>): Result<Quantity<U>>
export function measureResult(input: unknown): Result<Quantity>
export function measureResult(input: unknown): Result<Quantity> {
  return attempt(
    () => {
      walkData(input, { numbers: 'schema' })
      return freeze(reduce(measureSchema.parse(input), []))
    },
    'compile',
    'unit.invalid',
  )
}
