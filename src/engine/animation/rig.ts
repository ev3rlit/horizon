import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { canonical } from '../interval.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Part } from '../composition/dsl.js'
import {
  constraintSchema,
  prepareConstraints,
  type Constraint,
  type ConstraintStep,
  type ConstraintResult,
} from './constraints.js'
import type { Seconds } from '../composition/schema.js'
import type { ContactSample } from './projection.js'
import type { Measure, Unit, Quantity } from '../units/index.js'
import { checkUnit } from '../units/range.js'
import { atStop } from './blend.js'
import { clipSchema, prepareClip, type Clip, type Pose } from './clip.js'
import { skeletonSchema, type Skeleton, type JointPose, type PoseInputs } from './joint.js'
import { lowerStop, weightAt } from './profile.js'
import { transforms } from './rigid.js'
import { prepareSkeleton } from './skeleton.js'
import { readTick } from './track.js'
import { blendTreeSchema, prepareBlendTree, readDriver, type BlendTree } from './tree.js'

const motionSchema = z.discriminatedUnion('kind', [clipSchema, blendTreeSchema])
export const rigSchema = z.strictObject({
  kind: z.literal('rig'),
  version: z.literal(1),
  skeleton: skeletonSchema,
  motion: motionSchema,
  constraints: z.array(constraintSchema).min(1).max(128).optional(),
})
type Motion = Clip | BlendTree
export type Rig<R extends Skeleton = Skeleton, M extends Motion = Motion> = {
  kind: 'rig'
  version: 1
  skeleton: R
  motion: M
  constraints?: Constraint<R['joints'][number]['id'], R['space']>[]
}

type Channels<M extends Motion> = M extends Clip
  ? Pose<M>
  : M extends BlendTree<Unit, infer C>
    ? Pose<C>
    : never
// Open declarations loaded from a file are checked by the compiler. For
// literal declarations also check names and units at the authoring site.
type Compatible<R extends Skeleton, M extends Motion> = string extends
  keyof PoseInputs<R> | keyof Channels<M>
  ? unknown
  : Channels<M> extends PoseInputs<R>
    ? unknown
    : never

export function rig<R extends Skeleton, M extends Motion>(
  skeleton: R,
  motion: M & Compatible<NoInfer<R>, NoInfer<M>>,
): Rig<R, M> {
  return { kind: 'rig', version: 1, skeleton, motion }
}
export function rigResult<R extends Skeleton, M extends Motion>(
  skeleton: R | Result<R>,
  motion: (M | Result<M>) & Compatible<NoInfer<R>, NoInfer<M>>,
): Result<Rig<R, M>>
export function rigResult(skeleton: Skeleton | Result<Skeleton>, motion: Motion | Result<Motion>) {
  return withParts<Skeleton | Motion, Rig>(
    [skeleton, motion],
    ([body, source]) =>
      rigSchema.parse({ kind: 'rig', version: 1, skeleton: body, motion: source }) as Rig,
  )
}

type DistanceChannels<R extends Skeleton, M extends Motion> = string extends keyof Channels<M>
  ? string
  : {
      [K in keyof Channels<M>]: Channels<M>[K] extends Quantity<R['space']['unit']> ? K : never
    }[keyof Channels<M>] &
      string
type Condition<R extends Skeleton, M extends Motion> = Constraint<
  NoInfer<R['joints'][number]['id']>,
  NoInfer<R['space']>,
  NoInfer<DistanceChannels<R, M>>
>
export function constrain<R extends Skeleton, M extends Motion>(
  base: Rig<R, M>,
  ...parts: Part<Condition<R, M>>[]
): Rig<R, M> {
  const additional = parts.flat()
  return additional.length
    ? { ...base, constraints: [...(base.constraints ?? []), ...additional] }
    : base
}
export function constrainResult<R extends Skeleton, M extends Motion>(
  base: Rig<R, M> | Result<Rig<R, M>>,
  ...parts: ResultPart<Condition<R, M>>[]
): Result<Rig<R, M>>
export function constrainResult(base: Rig | Result<Rig>, ...parts: ResultPart<Constraint>[]) {
  return withParts<Rig | Constraint, Rig>(
    [base, ...parts],
    ([source, ...constraints]) =>
      rigSchema.parse(constrain(source as Rig, constraints as Constraint[])) as Rig,
  )
}

export type RigTrace<R extends Skeleton = Skeleton> = Readonly<{
  pose: JointPose<R>
  constraints: readonly ConstraintResult[]
  contacts?: readonly ContactSample[]
}>

export type JointBuffer<R extends Skeleton = Skeleton> = Readonly<{
  space: R['space']
  order: readonly R['joints'][number]['id'][]
  positions: Float64Array
  rotations: Float64Array
}>
export type RigBinding = Readonly<{
  id: string
  unit: Unit
  uses: readonly SourcePath[]
  channels: readonly SourcePath[]
}>
type Driver<M extends Motion> = Motion extends M
  ? [driver?: Measure]
  : M extends BlendTree
    ? [driver: Measure<M['unit']>]
    : []
export type RigPlan<R extends Skeleton = Skeleton, M extends Motion = Motion> = Readonly<{
  ir: Rig<R, M>
  bindings: readonly RigBinding[]
  driver: Readonly<{ unit: Unit; stops: readonly number[] }> | null
  duration: Seconds
  order: JointBuffer<R>['order']
  rest: JointPose<R>
  constraints: readonly ConstraintStep[]
  read(time: number, ...args: Driver<M>): Result<JointPose<R>>
  trace(time: number, ...args: Driver<M>): Result<RigTrace<R>>
  createBuffer(): JointBuffer<R>
  readInto(buffer: JointBuffer<R>, time: number, ...args: Driver<M>): Result<JointBuffer<R>>
}>

function prepareMotion(motion: z.output<typeof motionSchema>) {
  if (motion.kind === 'clip') {
    const { rows, duration } = prepareClip(motion, ['motion'])
    return {
      duration,
      driver: null,
      columns: rows.map((row) => ({ id: row.id, unit: row.ir.unit, rows: [row] })),
    }
  }
  const { plan, columns } = prepareBlendTree(motion, ['motion'])
  return { duration: plan.duration, driver: { unit: motion.unit, stops: plan.stops }, columns }
}

export function compileRig<R extends Skeleton, M extends Motion>(source: Rig<R, M>): RigPlan<R, M>
export function compileRig(source: unknown): RigPlan
export function compileRig(source: unknown): RigPlan {
  checkTree(source)
  const ir = freeze(rigSchema.parse(source))
  const { inputs, rows, parents, order, rest, buffer, solve, materialize, register } = prepareSkeleton(
    ir.skeleton,
    ['skeleton'],
  )
  const { duration, driver, columns } = prepareMotion(ir.motion)
  const { steps: constraints, apply } = prepareConstraints(
    (ir as Rig).constraints ?? [],
    rows,
    parents,
    order,
    { space: ir.skeleton.space, register },
  )
  const index = new Map(columns.map((column) => [column.id, column]))
  const sources = inputs.map(({ id, unit, uses }) => {
    const found = index.get(id)
    if (!found)
      throw new EngineFault(
        issue('animation.missingInput', {
          phase: 'compile',
          path: [...uses[0], 'id'],
          context: { id, unit },
        }),
      )
    checkUnit(found.unit, unit, [...found.rows[0].path, 'track', 'unit'])
    return found.rows
  })
  const bindings = inputs.map((input, i) => ({ ...input, channels: sources[i].map((row) => row.path) }))
  const values = new Float64Array(inputs.length)

  // The typed channel table is resolved at link time. Each sample searches
  // the driver axis once, then reads only columns used by this skeleton.
  function evaluate(
    time: number,
    control?: Measure,
    report?: ConstraintResult[],
    contacts?: ContactSample[],
  ) {
    const tick = readTick(time)
    if (typeof tick !== 'number') throw new EngineFault(tick.error)
    let lower = 0,
      weight = 0
    if (driver && control !== undefined) {
      const x = readDriver(driver.unit, control)
      if (typeof x !== 'number') throw new EngineFault(x.error)
      lower = lowerStop(driver.stops, x)
      weight = weightAt(driver.stops, lower, x)
    } else if (driver || control !== undefined) {
      throw new EngineFault(
        issue('animation.driver', {
          kind: 'rejection',
          path: ['driver'],
          context: { expected: driver?.unit ?? null },
        }),
      )
    }
    for (let i = 0; i < sources.length; i++) values[i] = atStop(sources[i], lower, weight, tick)
    solve(values, buffer)
    if (constraints.length) apply(buffer, values, report, contacts)
  }

  const initial = buffer.packed.slice()
  const outputs = new WeakMap<JointBuffer, Float64Array>()
  function createBuffer() {
    const { packed, positions, rotations } = transforms(order.length)
    packed.set(initial)
    const output = Object.freeze({ space: ir.skeleton.space, order, positions, rotations })
    outputs.set(output, packed)
    return output
  }
  function read(time: number, control?: Measure) {
    return attempt(
      () => {
        evaluate(time, control)
        return materialize(buffer)
      },
      'runtime',
      'animation.pose',
    )
  }
  function trace(time: number, control?: Measure) {
    return attempt(
      () => {
        const report: ConstraintResult[] = []
        const contacts: ContactSample[] = []
        evaluate(time, control, report, contacts)
        return freeze({
          pose: materialize(buffer),
          constraints: report,
          ...(contacts.length ? { contacts } : {}),
        })
      },
      'runtime',
      'animation.pose',
    )
  }
  function readInto(target: JointBuffer, time: number, control?: Measure) {
    return attempt(
      () => {
        const output = outputs.get(target)
        if (!output || !output.length)
          throw new EngineFault(issue('animation.buffer', { kind: 'rejection', path: ['buffer'] }))
        evaluate(time, control)
        const source = buffer.packed
        for (let i = 0; i < source.length; i++) source[i] = canonical(source[i])
        output.set(source)
        return target
      },
      'runtime',
      'animation.pose',
    )
  }
  return freeze({
    ir: ir as Rig,
    bindings,
    driver,
    duration,
    order,
    rest,
    constraints,
    read,
    trace,
    createBuffer,
    readInto,
  })
}

export function compileRigResult<R extends Skeleton, M extends Motion>(
  source: Rig<R, M>,
): Result<RigPlan<R, M>>
export function compileRigResult(source: unknown): Result<RigPlan>
export function compileRigResult(source: unknown) {
  return attempt(() => compileRig(source), 'compile', 'animation.invalid')
}

export function inspectRig({ ir, order, bindings, duration, driver }: RigPlan) {
  return freeze({
    space: ir.skeleton.space,
    joints: ir.skeleton.joints.map(({ id, parent }) => ({ id, parent })),
    order,
    bindings,
    duration,
    driver,
  })
}
