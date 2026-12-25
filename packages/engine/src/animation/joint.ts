import { z } from 'zod'
import { id } from '../identifier.js'
import { lengthUnit, spaceSchema, type Space, type Length } from '../space.js'
import { EngineFault, issue, type Result, type Success } from '../result.js'
import type { Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { measureSchema, type Measure, type Quantity } from '../units/index.js'

const triple = z.tuple([z.number(), z.number(), z.number()])
export const axis = z.union([z.enum(['x', 'y', 'z']), triple])
const angleUnit = z.enum(['deg', 'rad'])
const value = (unit: typeof lengthUnit | typeof angleUnit) =>
  z.union([z.strictObject({ kind: z.literal('drive'), id, unit }), measureSchema])
export const distanceSchema = value(lengthUnit)
const step = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('offset'), unit: lengthUnit, xyz: triple }),
  z.strictObject({ kind: z.literal('slide'), axis, value: distanceSchema }),
  z.strictObject({ kind: z.literal('turn'), axis, value: value(angleUnit) }),
])
const jointSchema = z.strictObject({
  kind: z.literal('joint'),
  id,
  parent: id.nullable(),
  steps: z.array(step).max(32),
})
const maxJoints = 512
const joints = z.array(jointSchema).max(maxJoints)
export const skeletonSchema = z.strictObject({
  kind: z.literal('skeleton'),
  version: z.literal(1),
  space: spaceSchema,
  joints: joints.min(1),
})
// Validate envelopes before lowering them to a single list of joints. An
// empty fragment can be a starting value, but a compiled skeleton needs a joint.
const fragment = skeletonSchema.extend({ joints })
const assembly = z.strictObject({
  parts: z.tuple(
    [z.union([spaceSchema, fragment])],
    z.discriminatedUnion('kind', [jointSchema, fragment]),
  ),
})
export type Direction = 'x' | 'y' | 'z' | readonly [number, number, number]
type Angle = z.infer<typeof angleUnit>
type MotionUnit = Length | Angle
export type Drive<I extends string = string, U extends MotionUnit = MotionUnit> = {
  kind: 'drive'
  id: I
  unit: U
}
type Amount<U extends MotionUnit> = Drive<string, U> | Measure<U>
export type JointStep =
  | { kind: 'offset'; unit: Length; xyz: readonly [number, number, number] }
  | { kind: 'turn'; axis: Direction; value: Amount<Angle> }
  | { kind: 'slide'; axis: Direction; value: Amount<Length> }
export type Joint<I extends string = string, T extends JointStep = JointStep> = {
  kind: 'joint'
  id: I
  parent: string | null
  steps: T[]
}
export type Skeleton<S extends Space = Space, J extends Joint = Joint> = {
  kind: 'skeleton'
  version: 1
  space: S
  joints: J[]
}
export type JointTransform = Readonly<{
  position: readonly [number, number, number]
  /** Unit quaternion in x,y,z,w order. */
  rotation: readonly [number, number, number, number]
}>
export type JointPose<R extends Skeleton = Skeleton> = Readonly<{
  space: R['space']
  joints: { readonly [I in R['joints'][number]['id']]: JointTransform }
}>
type Driven<T> = T extends { value: infer V } ? Extract<V, Drive> : never
type Drivers<R extends Skeleton> = Driven<R['joints'][number]['steps'][number]>
export type PoseInputs<R extends Skeleton = Skeleton> = {
  readonly [D in Drivers<R> as D['id']]: Quantity<D['unit']>
}
export const drive = <const I extends string, U extends MotionUnit>(id: I, unit: U): Drive<I, U> => ({
  kind: 'drive',
  id,
  unit,
})
export const offset = (unit: Length, x: number, y: number, z: number) =>
  ({ kind: 'offset', unit, xyz: [x, y, z] }) as const
export const turn = <V extends Amount<Angle>>(axis: Direction, value: V) =>
  ({ kind: 'turn', axis, value }) as const
export const slide = <V extends Amount<Length>>(axis: Direction, value: V) =>
  ({ kind: 'slide', axis, value }) as const
type Member<T> = T extends readonly (infer V)[] ? V : T
export function joint<const I extends string, const P extends readonly Part<JointStep>[]>(
  id: I,
  parent: string | null,
  ...parts: P
): Joint<I, Member<P[number]>>
export function joint(id: string, parent: string | null, ...parts: Part<JointStep>[]): Joint {
  return { kind: 'joint', id, parent, steps: parts.flat() }
}
type Row<T> = T extends Joint
  ? T
  : T extends Skeleton
    ? T['joints'][number]
    : T extends readonly (infer V)[] | Success<infer V>
      ? Row<V>
      : never
type Coordinate<B extends Skeleton | Space> = B extends Skeleton ? B['space'] : Extract<B, Space>
type Joined<B extends Skeleton | Space, P extends readonly unknown[]> = Skeleton<
  Coordinate<B>,
  Row<B> | Row<P[number]>
>
type Piece<B extends Skeleton | Space> = Joint | Skeleton<NoInfer<Coordinate<B>>>

/** Fragments can refer to a parent supplied by a later fragment. Only
 * compilation closes the hierarchy and establishes the evaluation order. */
export function skeleton<const B extends Skeleton | Space, const P extends readonly Part<Piece<B>>[]>(
  base: B,
  ...parts: P
): Joined<B, P>
export function skeleton(base: Skeleton | Space, ...parts: Part<Joint | Skeleton>[]): Skeleton {
  const space = 'kind' in base ? base.space : base
  const joints: Joint[] = 'kind' in base ? base.joints.slice() : []
  for (const [index, part] of parts.flat().entries()) {
    if (part.kind === 'joint') joints.push(part)
    else {
      for (const key of ['id', 'unit'] as const)
        if (part.space[key] !== space[key])
          throw new EngineFault(
            issue(key === 'id' ? 'animation.space' : 'unit.mismatch', {
              phase: 'compile',
              path: ['parts', index + 1, 'space', key],
              context: { actual: part.space[key], expected: space[key] },
            }),
          )
      joints.push(...part.joints)
    }
  }
  return { kind: 'skeleton', version: 1, space, joints }
}
export function skeletonResult<
  const B extends Skeleton | Space,
  const P extends readonly ResultPart<Piece<B>>[],
>(base: B | Result<B>, ...parts: P): Result<Joined<B, P>>
export function skeletonResult(
  base: Skeleton | Space | Result<Skeleton | Space>,
  ...parts: ResultPart<Joint | Skeleton>[]
) {
  return withParts<Space | Joint | Skeleton, Skeleton>([base, ...parts], (parts) => {
    const {
      parts: [first, ...rest],
    } = assembly.parse({ parts })
    const result = skeleton(first as Space | Skeleton, rest as (Joint | Skeleton)[])
    if (!result.joints.length || result.joints.length > maxJoints) skeletonSchema.parse(result)
    return result
  })
}
