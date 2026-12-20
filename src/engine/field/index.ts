import { freeze, walkData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { quantity, rangeSchema, type Quantity, type Unit } from '../units/index.js'
import {
  checkSpace,
  fieldSchema,
  pointSchema,
  prepare,
  type Field,
  type Point,
  type Space,
} from './scalar.js'

export { sample } from '../units/index.js'
export {
  axis,
  fieldSchema,
  lattice,
  point,
  pointSchema,
  sampleSchema,
  scalarField,
  space,
  spaceSchema,
  type Field,
  type Point,
  type Space,
} from './scalar.js'

export type FieldPlan<S extends Space = Space, U extends Unit = Unit> = Readonly<{
  ir: Field<S, U>
  bounds: Readonly<{ unit: U; min: number; max: number }>
  read(point: Point<S>): Result<Quantity<U>>
}>

export const fieldSummarySchema = fieldSchema
  .pick({ lattice: true, filter: true, edge: true })
  .extend({ bounds: rangeSchema })
export function inspectField({ ir, bounds }: FieldPlan) {
  const { lattice, filter, edge } = ir
  return { lattice, filter, edge, bounds }
}

export function compileField<S extends Space, U extends Unit>(field: Field<S, U>): FieldPlan<S, U>
export function compileField(input: unknown): FieldPlan
export function compileField(input: unknown): FieldPlan {
  walkData(input, { numbers: 'schema' })
  const ir = freeze(fieldSchema.parse(input))
  const grid = prepare(ir, [])
  const read = (input: Point) =>
    attempt(
      () => {
        walkData(input, { numbers: 'schema' })
        const { space, x, z } = pointSchema.parse(input)
        checkSpace(space, ir.lattice.space, ['space'], 'runtime')
        return Object.freeze(quantity(ir.unit, grid.read(x, z, [], 'runtime')))
      },
      'runtime',
      'field.read',
    )
  return Object.freeze({ ir, bounds: grid.bounds, read })
}

export function compileFieldResult<S extends Space, U extends Unit>(
  field: Field<S, U>,
): Result<FieldPlan<S, U>>
export function compileFieldResult(input: unknown): Result<FieldPlan>
export function compileFieldResult(input: unknown) {
  return attempt(() => compileField(input), 'compile', 'field.invalid')
}
