import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { quantity, rangeSchema, type Quantity, type Unit } from '../units/index.js'
import { invalid, sampleCount, type Samples } from './buffer.js'
import {
  checkSpace,
  fieldSchema,
  pointSchema,
  spaceSchema,
  prepare,
  type Field,
  type Point,
  type Space,
} from './scalar.js'

export { sample } from '../units/index.js'
export { elevationPatch, type ElevationWindow } from './elevation.js'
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
  windowSchema,
  type FieldWindow,
  type Field,
  type Point,
  type Space,
} from './scalar.js'

export type Readings<U extends Unit = Unit> = Readonly<{ unit: U; values: Float64Array }>
export type FieldPlan<S extends Space = Space, U extends Unit = Unit> = Readonly<{
  ir: Field<S, U>
  lattice: Field<S, U>['lattice']
  bounds: Readonly<{ unit: U; min: number; max: number }>
  read(point: Point<S>): Result<Quantity<U>>
  readMany(space: S, x: Samples, z: Samples): Result<Readings<U>>
}>

export const fieldSummarySchema = fieldSchema
  .pick({ lattice: true, filter: true, edge: true, padding: true })
  .extend({ bounds: rangeSchema })
export function inspectField({ ir, bounds, lattice }: FieldPlan) {
  const { filter, edge, padding } = ir
  return { lattice, filter, edge, bounds, ...(padding === undefined ? {} : { padding }) }
}

const frameSchema = z.strictObject({ space: spaceSchema })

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
  const readMany = (input: Space, x: Samples, z: Samples) =>
    attempt(
      () => {
        const request = { space: input }
        walkData(request)
        const { space: frame } = frameSchema.parse(request)
        checkSpace(frame, ir.lattice.space, ['space'], 'runtime')
        const count = sampleCount(x, ['x']),
          rows = sampleCount(z, ['z'])
        if (count !== rows) invalid('field.length', ['z'], { expected: count, actual: rows })
        const values = new Float64Array(count)
        const root: (string | number)[] = []
        for (let i = 0; i < count; i++) {
          const a = x[i],
            b = z[i]
          if (!Number.isFinite(a)) invalid('math.nonFinite', ['x', i])
          if (!Number.isFinite(b)) invalid('math.nonFinite', ['z', i])
          values[i] = grid.read(a, b, root, 'runtime', i)
        }
        return Object.freeze({ unit: ir.unit, values })
      },
      'runtime',
      'field.read',
    )
  return Object.freeze({ ir, lattice: freeze(grid.lattice), bounds: grid.bounds, read, readMany })
}

export function compileFieldResult<S extends Space, U extends Unit>(
  field: Field<S, U>,
): Result<FieldPlan<S, U>>
export function compileFieldResult(input: unknown): Result<FieldPlan>
export function compileFieldResult(input: unknown) {
  return attempt(() => compileField(input), 'compile', 'field.invalid')
}
