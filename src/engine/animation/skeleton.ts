import { z } from 'zod'
import { id } from '../identifier.js'
import { checkTree, freeze, walkData } from '../declarations.js'
import { DependencyCycle, executionOrder } from '../composition/graph.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { measureResult, quantitySchema, type Unit } from '../units/index.js'
import { conversion } from '../units/catalog.js'
import { checkUnit } from '../units/range.js'
import { skeletonSchema, type Skeleton, type JointPose, type PoseInputs } from './joint.js'
import {
  atRow,
  inherit,
  rotate,
  transforms,
  translate,
  unitAxis,
  type Transforms,
  type Triple,
} from './rigid.js'

type Data = z.output<typeof skeletonSchema>
type Input = { id: string; unit: Unit; uses: SourcePath[] }
export type SkeletonPlan<R extends Skeleton = Skeleton> = Readonly<{
  ir: R
  order: readonly string[]
  inputs: readonly Readonly<{ id: string; unit: Unit; uses: readonly SourcePath[] }>[]
  rest: JointPose<R>
  read(pose: Skeleton extends R ? unknown : PoseInputs<R>): Result<JointPose<R>>
}>
const poseSchema = z.strictObject({ pose: z.record(id, quantitySchema) })
function hierarchy({ joints }: Data, path: SourcePath) {
  const indices = new Map<string, number>()
  const graph = new Map<string, string[]>()
  for (const [i, { id, parent }] of joints.entries()) {
    const first = indices.get(id)
    if (first !== undefined)
      throw new EngineFault(
        issue('animation.duplicate', {
          phase: 'compile',
          path: [...path, 'joints', i, 'id'],
          context: { id, first },
        }),
      )
    indices.set(id, i)
    graph.set(id, parent === null ? [] : [parent])
  }
  for (const [i, { parent }] of joints.entries())
    if (parent !== null && !indices.has(parent))
      throw new EngineFault(
        issue('animation.parent', {
          phase: 'compile',
          path: [...path, 'joints', i, 'parent'],
          context: { parent },
        }),
      )
  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (error) {
    if (!(error instanceof DependencyCycle)) throw error
    const cycle = error.cycle
    throw new EngineFault(
      issue('animation.cycle', {
        phase: 'compile',
        path: [...path, 'joints', indices.get(cycle[0])!, 'parent'],
        context: { cycle },
      }),
    )
  }
  const rows = new Map(order.map((id, i) => [id, i]))
  const parents = Int32Array.from(order, (id) => {
    const parent = joints[indices.get(id)!].parent
    return parent === null ? -1 : rows.get(parent)!
  })
  return { indices, order, rows, parents }
}

type Translation = { kind: 'move'; axis: Triple; index: number; value: number; path: SourcePath }
type Fixed = { kind: 'fixed'; axis: Triple; sin: number; cos: number }
type Variable = { kind: 'turn'; axis: Triple; index: number; scale: number }
type Op = Translation | Fixed | Variable

/** Lower joint names and shared channel inputs once. Preserve the written
 * order of local transforms, even when a hierarchy is declared backwards. */
export function prepareSkeleton(data: Data, path: SourcePath = []) {
  const { order, indices, rows, parents } = hierarchy(data, path)
  const inputs: Input[] = []
  const channels = new Map<string, number>()
  function register(id: string, unit: Unit, at: SourcePath) {
    let index = channels.get(id)
    if (index === undefined) {
      index = inputs.length
      channels.set(id, index)
      inputs.push({ id, unit, uses: [] })
    }
    checkUnit(unit, inputs[index].unit, [...at, 'unit'])
    inputs[index].uses.push(at)
    return index
  }
  const ops = data.joints.map(({ steps }, i) =>
    steps.map((part, j): Op => {
      const root = [...path, 'joints', i, 'steps', j]
      if (part.kind === 'offset') {
        checkUnit(part.unit, data.space.unit, [...root, 'unit'])
        return { kind: 'move', axis: part.xyz, index: -1, value: 1, path: root }
      }
      const axis = unitAxis(part.axis, [...root, 'axis'])
      const at = [...root, 'value']
      const source = part.value
      let unit: Unit,
        index = -1,
        value = 0
      if (source.kind === 'drive') {
        unit = source.unit
        index = register(source.id, unit, at)
      } else {
        const result = measureResult(source)
        if (!result.ok) throw new EngineFault({ ...result.error, path: [...at, ...result.error.path] })
        unit = result.value.unit
        value = result.value.value
      }
      const where = source.kind === 'drive' || source.kind === 'quantity' ? [...at, 'unit'] : at
      if (part.kind === 'slide') {
        checkUnit(unit, data.space.unit, where)
        return { kind: 'move', axis, index, value, path: root }
      }
      const scale = conversion(unit, 'rad', where).apply(0.5)
      if (index >= 0) return { kind: 'turn', axis, index, scale }
      return { kind: 'fixed', axis, sin: Math.sin(value * scale), cos: Math.cos(value * scale) }
    }),
  )
  const actions = order.map((id) => ops[indices.get(id)!])
  function solve(values: Float64Array, target: Transforms, phase: 'compile' | 'runtime' = 'runtime') {
    for (let i = 0; i < parents.length; i++) {
      inherit(target, i, parents[i])
      for (const op of actions[i]) {
        if (op.kind === 'move') {
          if (!translate(target, i, op.axis, op.index < 0 ? op.value : values[op.index]))
            throw new EngineFault(
              issue('math.nonFinite', { phase, path: op.path, context: { joint: order[i] } }),
            )
        } else if (op.kind === 'fixed') rotate(target, i, op.axis, op.sin, op.cos)
        else {
          const half = values[op.index] * op.scale
          rotate(target, i, op.axis, Math.sin(half), Math.cos(half))
        }
      }
    }
  }
  function materialize(buffer: Transforms): JointPose {
    const joints = Object.fromEntries(order.map((id, i) => [id, atRow(buffer, i)]))
    return freeze({ space: data.space, joints })
  }
  function sample(pose: unknown): Float64Array {
    walkData(pose, { prefix: ['pose'] })
    const values = poseSchema.parse({ pose }).pose
    const numbers = new Float64Array(inputs.length)
    for (const [i, { id, unit }] of inputs.entries()) {
      if (!Object.hasOwn(values, id))
        throw new EngineFault(
          issue('animation.missingInput', {
            kind: 'rejection',
            path: ['pose', id],
            context: { id, unit },
          }),
        )
      const n = values[id]
      if (n.unit !== unit)
        throw new EngineFault(
          issue('unit.mismatch', {
            kind: 'rejection',
            path: ['pose', id, 'unit'],
            context: { actual: n.unit, expected: unit },
          }),
        )
      numbers[i] = n.value
    }
    return numbers
  }
  const buffer = transforms(order.length)
  solve(new Float64Array(inputs.length), buffer, 'compile')
  const rest = materialize(buffer)
  function read(pose: unknown): Result<JointPose> {
    return attempt(
      () => {
        const values = sample(pose)
        solve(values, buffer)
        return materialize(buffer)
      },
      'runtime',
      'animation.pose',
    )
  }
  return { order, inputs, rows, parents, register, solve, materialize, sample, read, rest, buffer }
}
export function compileSkeleton<R extends Skeleton>(source: R): SkeletonPlan<R>
export function compileSkeleton(source: unknown): SkeletonPlan
export function compileSkeleton(source: unknown): SkeletonPlan {
  checkTree(source)
  const data = freeze(skeletonSchema.parse(source))
  const { order, inputs, rest, read } = prepareSkeleton(data)
  return freeze({ ir: data as Skeleton, order, inputs, rest, read })
}
export function compileSkeletonResult<R extends Skeleton>(source: R): Result<SkeletonPlan<R>>
export function compileSkeletonResult(source: unknown): Result<SkeletonPlan>
export function compileSkeletonResult(source: unknown) {
  return attempt(() => compileSkeleton(source), 'compile', 'animation.invalid')
}

export function inspectSkeleton(plan: SkeletonPlan) {
  return freeze({
    space: plan.ir.space,
    joints: plan.ir.joints.map(({ id, parent }) => ({ id, parent })),
    order: plan.order,
    inputs: plan.inputs,
  })
}
