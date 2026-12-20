import { z } from 'zod'
import { id } from '../identifier.js'
import { canonical, finiteSpan } from '../interval.js'
import { EngineFault, issue, type ErrorPhase, type SourcePath } from '../result.js'
import { unitSchema, unitFault, type Unit } from '../units/catalog.js'
import { checkedValue } from '../units/range.js'
import { nearestGrid, linearGrid, monotoneFloatGrid, monotoneGrid } from './grid.js'

const length = unitSchema.extract(['m', 'cm', 'km'])
type Length = z.infer<typeof length>
export const spaceSchema = z.strictObject({ id, unit: length })
export type Space<Id extends string = string, U extends Length = Length> = Readonly<{ id: Id; unit: U }>
export const space = <const Id extends string, U extends Length>(id: Id, unit: U): Space<Id, U> => ({
  id,
  unit,
})
export const pointSchema = z.strictObject({ space: spaceSchema, x: z.number(), z: z.number() })
export type Point<S extends Space = Space> = Readonly<{ space: S; x: number; z: number }>
export const point = <S extends Space>(space: S, x: number, z: number): Point<S> => ({ space, x, z })

// Keep an inline grid small enough to compose with other declarations under
// the engine's tree budget. Larger terrain assets are sampled in patches.
const capacity = 65536
const axisSchema = z.strictObject({
  min: z.number(),
  max: z.number(),
  count: z
    .int()
    .min(2)
    .max(capacity / 2),
})
type Axis = z.infer<typeof axisSchema>
export const axis = (min: number, max: number, count: number): Axis => ({ min, max, count })
const latticeSchema = z.strictObject({ space: spaceSchema, x: axisSchema, z: axisSchema })
type Lattice<S extends Space> = Readonly<{ space: S; x: Axis; z: Axis }>
export const lattice = <S extends Space>(space: S, x: Axis, z: Axis): Lattice<S> => ({ space, x, z })

export const fieldSchema = z.strictObject({
  kind: z.literal('scalarField'),
  version: z.literal(1),
  lattice: latticeSchema,
  unit: unitSchema,
  values: z.array(z.number()).min(4).max(capacity),
  filter: z.enum(['nearest', 'linear', 'monotone']),
  edge: z.enum(['reject', 'clamp']),
})
type Data = z.infer<typeof fieldSchema>
export type Field<S extends Space = Space, U extends Unit = Unit> = Readonly<
  Omit<Data, 'lattice' | 'unit'> & { lattice: Lattice<S>; unit: U }
>
type Options = Partial<Pick<Data, 'filter' | 'edge'>>
export const scalarField = <S extends Space, U extends Unit>(
  lattice: Lattice<S>,
  unit: U,
  values: readonly number[],
  { filter = 'linear', edge = 'reject' }: Options = {},
): Field<S, U> => ({ kind: 'scalarField', version: 1, lattice, unit, values: [...values], filter, edge })

export const sampleSchema = z.strictObject({
  kind: z.literal('sample'),
  field: fieldSchema,
  at: pointSchema,
})
export type Sample = z.infer<typeof sampleSchema>

function coordinate(axis: Axis, path: SourcePath) {
  const { min, max, count } = axis
  if (!finiteSpan(axis)) unitFault('field.axis', [...path, 'max'], { min, max })
  const last = count - 1
  const span = max - min
  const step = span / last
  if (min + step === min || max - step === max)
    unitFault('field.resolution', [...path, 'count'], { min, max, count })
  const scale = last / span
  return (v: number) => {
    if (v <= min) return 0
    if (v >= max) return last
    return Math.min(last, Number.isFinite(scale) ? (v - min) * scale : ((v - min) / span) * last)
  }
}

export function checkSpace(actual: Space, expected: Space, path: SourcePath, phase: ErrorPhase) {
  if (actual.id !== expected.id)
    throw new EngineFault(
      issue('field.space', {
        phase,
        path: [...path, 'id'],
        context: { actual: actual.id, expected: expected.id },
      }),
    )
  if (actual.unit !== expected.unit)
    throw new EngineFault(
      issue('unit.mismatch', {
        phase,
        path: [...path, 'unit'],
        context: { actual: actual.unit, expected: expected.unit },
      }),
    )
}

/** The shape has already passed the schema. Check the relations between
 * members once and bind numeric storage, coordinates and interpolation. */
export function prepare<S extends Space, U extends Unit>(field: Field<S, U>, path: SourcePath) {
  const { lattice, unit, values, filter, edge } = field
  const x = coordinate(lattice.x, [...path, 'lattice', 'x'])
  const z = coordinate(lattice.z, [...path, 'lattice', 'z'])
  const columns = lattice.x.count,
    rows = lattice.z.count
  if (columns * rows !== values.length)
    unitFault('field.shape', [...path, 'values'], {
      columns,
      rows,
      expected: columns * rows,
      actual: values.length,
    })
  let min = Infinity,
    max = -Infinity,
    single = true
  const cell = [...path, 'values', 0]
  for (let i = 0; i < values.length; i++) {
    cell[cell.length - 1] = i
    const value = checkedValue(unit, values[i], cell)
    if (Math.fround(value) !== value) single = false
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  const data = single ? Float32Array.from(values) : Float64Array.from(values)
  const interpolate =
    filter === 'linear'
      ? linearGrid
      : filter === 'nearest'
        ? nearestGrid
        : single
          ? monotoneFloatGrid
          : monotoneGrid
  const bounds = Object.freeze({ unit, min, max })
  function read(xValue: number, zValue: number, path: SourcePath, phase: ErrorPhase, index?: number) {
    if (edge === 'reject') {
      const axis =
        xValue < lattice.x.min || xValue > lattice.x.max
          ? 'x'
          : zValue < lattice.z.min || zValue > lattice.z.max
            ? 'z'
            : undefined
      if (axis) {
        const { min, max } = lattice[axis]
        throw new EngineFault(
          issue('field.outside', {
            phase,
            kind: 'rejection',
            path: index === undefined ? [...path, axis] : [...path, axis, index],
            context: {
              space: lattice.space.id,
              unit: lattice.space.unit,
              value: axis === 'x' ? xValue : zValue,
              min,
              max,
            },
          }),
        )
      }
    }
    const value = interpolate(data, columns, rows, x(xValue), z(zValue))
    return canonical(Math.max(min, Math.min(max, value)))
  }
  return { bounds, read }
}

export function readSample({ field, at }: Sample, path: SourcePath) {
  const grid = prepare(field, [...path, 'field'])
  checkSpace(at.space, field.lattice.space, [...path, 'at', 'space'], 'compile')
  return grid.read(at.x, at.z, [...path, 'at'], 'compile')
}
