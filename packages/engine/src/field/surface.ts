import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { withParts } from '../composition/parts.js'
import { canonical } from '../interval.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { lengthUnit, type Length, type Space } from '../space.js'
import { measureResult, measureSchema, type Measure, type Quantity } from '../units/index.js'
import { checkUnit } from '../units/range.js'
import type { Samples } from './buffer.js'
import { readPoint, rowCount, checkPair } from './points.js'
import { fieldSchema, prepare, type Field, type Point } from './scalar.js'

export const surfaceSchema = z.strictObject({
  kind: z.literal('surface'),
  version: z.literal(1),
  field: fieldSchema.extend({ unit: lengthUnit }),
  radius: measureSchema,
})
export type Surface<S extends Space = Space> = Readonly<{
  kind: 'surface'
  version: 1
  field: Field<S, S['unit']>
  radius: Measure<S['unit']>
}>
export type SurfacePoint<S extends Space = Space> = Readonly<{
  space: S
  position: readonly [number, number, number]
  normal: readonly [number, number, number]
}>
export type SurfaceReadings<S extends Space = Space> = Readonly<{
  space: S
  heights: Float64Array
  normals: Float64Array
}>
export type SurfacePlan<S extends Space = Space> = Readonly<{
  ir: Surface<S>
  lattice: Field<S>['lattice']
  bounds: Readonly<{ unit: S['unit']; min: number; max: number }>
  radius: Quantity<S['unit']>
  read(at: Point<S>): Result<SurfacePoint<S>>
  readMany(space: S, x: Samples, z: Samples): Result<SurfaceReadings<S>>
}>

export function surface<S extends Space>(
  field: Field<S, NoInfer<S['unit']>>,
  radius: Measure<NoInfer<S['unit']>>,
): Surface<S> {
  return { kind: 'surface', version: 1, field, radius }
}
export function surfaceResult<S extends Space>(
  field: Field<S, NoInfer<S['unit']>> | Result<Field<S, NoInfer<S['unit']>>>,
  radius: Measure<NoInfer<S['unit']>> | Result<Measure<NoInfer<S['unit']>>>,
): Result<Surface<S>>
export function surfaceResult(
  field: Field<Space, Length> | Result<Field<Space, Length>>,
  radius: Measure<Length> | Result<Measure<Length>>,
) {
  return withParts<Field<Space, Length> | Measure<Length>, Surface>(
    [field, radius],
    ([field, radius]) => surfaceSchema.parse({ kind: 'surface', version: 1, field, radius }) as Surface,
  )
}

function slope(a: number, b: number, span: number) {
  const rise = b - a
  return Number.isFinite(rise) ? rise / span : b / span - a / span
}

function resolution(axis: 'x' | 'z', radius: number, index?: number): never {
  throw new EngineFault(
    issue('field.resolution', {
      kind: 'rejection',
      path: index === undefined ? [axis] : [axis, index],
      context: { radius },
    }),
  )
}

// The first sample enforces the field's domain policy. Clip only the
// footprint to a window, using the actual separation at its boundaries.
// A clamped field is constant in each direction outside its extent.
function sampler(grid: ReturnType<typeof prepare>, radius: number) {
  const { x, z } = grid.lattice
  const path: SourcePath = []
  return function sample(
    u: number,
    v: number,
    normals: Float64Array | number[],
    offset: number,
    index?: number,
  ) {
    const h = grid.read(u, v, path, 'runtime', index)
    let dx = 0,
      dz = 0
    if (u >= x.min && u <= x.max) {
      const left = Math.max(x.min, u - radius),
        right = Math.min(x.max, u + radius)
      if (left === right) resolution('x', radius, index)
      const a = left === u ? h : grid.read(left, v, path, 'runtime')
      const b = right === u ? h : grid.read(right, v, path, 'runtime')
      dx = slope(a, b, right - left)
      if (!Number.isFinite(dx)) resolution('x', radius, index)
    }
    if (v >= z.min && v <= z.max) {
      const near = Math.max(z.min, v - radius),
        far = Math.min(z.max, v + radius)
      if (near === far) resolution('z', radius, index)
      const a = near === v ? h : grid.read(u, near, path, 'runtime')
      const b = far === v ? h : grid.read(u, far, path, 'runtime')
      dz = slope(a, b, far - near)
      if (!Number.isFinite(dz)) resolution('z', radius, index)
    }
    const scale = Math.max(1, Math.abs(dx), Math.abs(dz))
    const a = -dx / scale,
      b = 1 / scale,
      c = -dz / scale
    const len = Math.sqrt(a * a + b * b + c * c)
    normals[offset] = canonical(a / len)
    normals[offset + 1] = b / len
    normals[offset + 2] = canonical(c / len)
    return h
  }
}

export function compileSurface<S extends Space>(source: Surface<S>): SurfacePlan<S>
export function compileSurface(source: unknown): SurfacePlan
export function compileSurface(source: unknown): SurfacePlan {
  walkData(source, { numbers: 'schema' })
  const ir = freeze(surfaceSchema.parse(source)) as Surface
  const { field } = ir
  const { space } = field.lattice
  checkUnit(field.unit, space.unit, ['field', 'unit'])
  const grid = prepare(field, ['field'])
  const result = measureResult(ir.radius)
  if (!result.ok) throw new EngineFault({ ...result.error, path: ['radius', ...result.error.path] })
  const radius = result.value
  const literal = ir.radius.kind === 'quantity'
  checkUnit(radius.unit, space.unit, literal ? ['radius', 'unit'] : ['radius'])
  if (radius.value <= 0)
    throw new EngineFault(
      issue('field.radius', {
        phase: 'compile',
        path: literal ? ['radius', 'value'] : ['radius'],
        context: { value: radius.value, unit: radius.unit },
      }),
    )
  const sample = sampler(grid, radius.value)
  function read(input: Point): Result<SurfacePoint> {
    return attempt(
      () => {
        const { x, z } = readPoint(space, input)
        const normal: [number, number, number] = [0, 0, 0]
        const y = sample(x, z, normal, 0)
        return freeze({ space, position: [canonical(x), y, canonical(z)] as const, normal })
      },
      'runtime',
      'field.read',
    )
  }
  function readMany(input: Space, x: Samples, z: Samples): Result<SurfaceReadings> {
    return attempt(
      () => {
        const n = rowCount(space, input, x, z)
        const heights = new Float64Array(n),
          normals = new Float64Array(n * 3)
        for (let i = 0; i < n; i++) {
          const u = x[i],
            v = z[i]
          checkPair(u, v, i)
          heights[i] = sample(u, v, normals, i * 3, i)
        }
        return Object.freeze({ space, heights, normals })
      },
      'runtime',
      'field.read',
    )
  }
  return Object.freeze({
    ir,
    lattice: freeze(grid.lattice),
    bounds: grid.bounds,
    radius,
    read,
    readMany,
  })
}

export function compileSurfaceResult<S extends Space>(source: Surface<S>): Result<SurfacePlan<S>>
export function compileSurfaceResult(source: unknown): Result<SurfacePlan>
export function compileSurfaceResult(source: unknown) {
  return attempt(() => compileSurface(source), 'compile', 'field.surface')
}
export function inspectSurface({ ir, lattice, bounds, radius }: SurfacePlan) {
  const { filter, edge, padding } = ir.field
  return Object.freeze({
    lattice,
    bounds,
    filter,
    edge,
    ...(padding === undefined ? {} : { padding }),
    radius,
  })
}
