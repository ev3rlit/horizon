import { z } from 'zod'
import { type Space } from '../space.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { canonical } from '../interval.js'
import { measureResult, type Measure, type Unit } from '../units/index.js'
import { checkUnit } from '../units/range.js'
import { checkSpace, point } from '../field/scalar.js'
import { compileSurfaceResult, surfaceSchema, type Surface } from '../field/surface.js'
import type { Reach } from './constraints.js'
import { axis, distanceSchema, type Direction, type Drive } from './joint.js'
import { moveBranch, unitAxis, type Triple, type Transforms } from './rigid.js'
import { position, rotateVector, swing, type ChainRows } from './two-bone.js'

export const projectionSchema = z.strictObject({
  kind: z.literal('projectOn'),
  surface: surfaceSchema,
  clearance: distanceSchema,
  alignment: z.strictObject({ kind: z.literal('alignToNormal'), axis }).optional(),
})
type Clearance<S extends Space, C extends string> = Measure<S['unit']> | Drive<C, S['unit']>
export type Projection<S extends Space = Space, C extends string = string> = {
  kind: 'projectOn'
  surface: Surface<S>
  clearance: Clearance<S, C>
  alignment?: { kind: 'alignToNormal'; axis: Direction }
}
export type Projected<
  N extends string = string,
  S extends Space = Space,
  C extends string = string,
> = Reach<N> & {
  projection: Projection<S, C>
}
export const projectOn = <N extends string, S extends Space, const C extends string = never>(
  aim: Reach<N>,
  surface: Surface<S>,
  clearance: Clearance<NoInfer<S>, C>,
): Projected<N, S, C> => ({ ...aim, projection: { kind: 'projectOn', surface, clearance } })
export const alignToNormal = <N extends string, S extends Space, C extends string>(
  projected: Projected<N, S, C>,
  axis: Direction,
): Projected<N, S, C> => ({
  ...projected,
  projection: { ...projected.projection, alignment: { kind: 'alignToNormal', axis } },
})
export const footIK = <N extends string, S extends Space, const C extends string = never>(
  aim: Reach<N>,
  surface: Surface<S>,
  clearance: Clearance<NoInfer<S>, C>,
  up: Direction = 'y',
) => alignToNormal(projectOn(aim, surface, clearance), up)

export type ContactSample = Readonly<{
  index: number
  position: Triple
  normal: Triple
  clearance: number
  goal: Triple
}>

export type ProjectionContext = {
  space: Space
  register: (id: string, unit: Unit, path: SourcePath) => number
}
function positiveHeight(value: number, path: SourcePath, phase: 'compile' | 'runtime') {
  if (value < 0)
    throw new EngineFault(
      issue('animation.clearance', { kind: 'rejection', phase, path, context: { value } }),
    )
  return canonical(value)
}

// A guide determines the horizontal coordinate. Normal distance is explicit:
// walking up a slope must not shear an offset sole away from its contact.
export function prepareProjection(
  source: Projection,
  index: number,
  chain: ChainRows,
  { space, register }: ProjectionContext,
) {
  const path = [...chain.path, 'projection']
  const surfacePath = [...path, 'surface']
  const terrain = compileSurfaceResult(source.surface)
  if (!terrain.ok)
    throw new EngineFault({ ...terrain.error, path: [...surfacePath, ...terrain.error.path] })
  const plan = terrain.value
  checkSpace(plan.lattice.space, space, [...surfacePath, 'field', 'lattice', 'space'], 'compile')
  const { clearance, alignment } = source
  const up = alignment && unitAxis(alignment.axis, [...path, 'alignment', 'axis'])
  const amount = [...path, 'clearance']
  let column = -1,
    constant = 0
  if (clearance.kind === 'drive') {
    checkUnit(clearance.unit, space.unit, [...amount, 'unit'])
    column = register(clearance.id, clearance.unit, amount)
  } else {
    const measured = measureResult(clearance)
    if (!measured.ok)
      throw new EngineFault({ ...measured.error, path: [...amount, ...measured.error.path] })
    const literal = clearance.kind === 'quantity'
    checkUnit(measured.value.unit, space.unit, literal ? [...amount, 'unit'] : amount)
    constant = positiveHeight(measured.value.value, literal ? [...amount, 'value'] : amount, 'compile')
  }
  function project(guide: Triple, values: Float64Array): ContactSample {
    const distance = column < 0 ? constant : positiveHeight(values[column], amount, 'runtime')
    const sample = plan.read(point(space, guide[0], guide[2]))
    if (!sample.ok)
      throw new EngineFault(
        issue('animation.surface', {
          kind: sample.error.kind,
          path: [...chain.path, 'target'],
          context: { index, space: space.id },
          cause: sample.error,
        }),
      )
    const { position, normal } = sample.value
    const goal: Triple = [
      canonical(position[0] + distance * normal[0]),
      canonical(position[1] + distance * normal[1]),
      canonical(position[2] + distance * normal[2]),
    ]
    if (!Number.isFinite(goal[0]) || !Number.isFinite(goal[1]) || !Number.isFinite(goal[2]))
      throw new EngineFault(issue('math.nonFinite', { kind: 'rejection', path: amount }))
    return { index, position, normal, clearance: distance, goal }
  }
  function align(frame: Transforms, normal: Triple) {
    if (!up) return
    const i = 4 * chain.tip,
      q = frame.rotations
    const from = rotateVector([q[i], q[i + 1], q[i + 2], q[i + 3]], up)
    const anchor = position(frame, chain.tip)
    moveBranch(frame, chain.end, anchor, anchor, swing(from, normal), path)
  }
  return { project, align }
}
