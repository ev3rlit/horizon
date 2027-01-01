/**
 * Values and surfaces over a ground plane, such as elevation or temperature, sampled by position.
 * @module
 */
import { freeze, walkData } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { lengthUnit } from '../space.js'
import { quantity, quantitySchema, rangeSchema, type Quantity, type Unit } from '../units/index.js'
import type { Samples } from './buffer.js'
import { readPoint, rowCount, checkPair } from './points.js'
import { fieldSchema, prepare, type Field, type Point, type Space } from './scalar.js'

export { sample } from '../units/index.js'
export * from './volume.js'
export * from './transport.js'
export {
  compile,
  type FieldOptions,
  type Program,
  type ProgramDocument,
  type FieldSpec,
  type Expressions,
} from './program.js'
export * from './precision.js'
export * from './distribution.js'
export * from './parallel.js'
export * from './tiles.js'
export * from './checkpoint.js'
export * from './laws.js'
export * from './laws-coupling.js'
export type { FieldBinding, Provider, Evidence, Reading, Reader } from './reader.js'
export * from './transfer.js'
export {
  define,
  derive,
  at,
  domainSchema,
  meaningSchema,
  type Domain,
  type Meaning,
  type PureRule,
  type Ref,
  type Source,
  type Derived,
  type Triple,
  type SampleValue,
} from './meaning.js'
export {
  surfaceSchema,
  surface,
  surfaceResult,
  compileSurface,
  compileSurfaceResult,
  inspectSurface,
  type Surface,
  type SurfacePoint,
  type SurfaceReadings,
  type SurfacePlan,
} from './surface.js'
export { readSurface, sampleField, surfacePort } from './operations.js'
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
export const surfaceSummarySchema = fieldSummarySchema.extend({
  bounds: rangeSchema.extend({ unit: lengthUnit }),
  radius: quantitySchema.extend({ unit: lengthUnit, value: quantitySchema.shape.value.positive() }),
})
export function inspectField({ ir, bounds, lattice }: FieldPlan) {
  const { filter, edge, padding } = ir
  return { lattice, filter, edge, bounds, ...(padding === undefined ? {} : { padding }) }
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
        const { x, z } = readPoint(ir.lattice.space, input)
        return Object.freeze(quantity(ir.unit, grid.read(x, z, [], 'runtime')))
      },
      'runtime',
      'field.read',
    )
  const readMany = (input: Space, x: Samples, z: Samples) =>
    attempt(
      () => {
        const count = rowCount(ir.lattice.space, input, x, z)
        const values = new Float64Array(count)
        const root: (string | number)[] = []
        for (let i = 0; i < count; i++) {
          const a = x[i],
            b = z[i]
          checkPair(a, b, i)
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
