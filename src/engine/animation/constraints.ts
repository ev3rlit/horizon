import { z } from 'zod'
import { executionOrder, DependencyCycle } from '../composition/graph.js'
import { id } from '../identifier.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import type { Space } from '../space.js'
import {
  projectionSchema,
  prepareProjection,
  type Projection,
  type ProjectionContext,
  type ContactSample,
} from './projection.js'
import { axis, type Direction } from './joint.js'
import { unitAxis, type Transforms } from './rigid.js'
import { position, solveChain, type ChainRows, type ReachState } from './two-bone.js'

export const twoBoneSchema = z.strictObject({
  kind: z.literal('twoBone'),
  root: id,
  hinge: id,
  tip: id,
  pole: axis,
})
const policy = z.enum(['reject', 'clamp'])
export const constraintSchema = z.strictObject({
  kind: z.literal('reach'),
  chain: twoBoneSchema,
  target: id,
  outside: policy,
  projection: projectionSchema.optional(),
})
export type TwoBone<N extends string = string> = {
  kind: 'twoBone'
  root: N
  hinge: N
  tip: N
  pole: Direction
}
export type OutsideReach = z.infer<typeof policy>
export type Reach<N extends string = string> = {
  kind: 'reach'
  chain: TwoBone<N>
  target: N
  outside: OutsideReach
}
export type Constraint<
  N extends string = string,
  S extends Space = Space,
  C extends string = string,
> = Reach<N> & { projection?: Projection<S, C> }
export const twoBone = <const N extends string>(
  root: N,
  hinge: N,
  tip: N,
  pole: Direction,
): TwoBone<N> => ({
  kind: 'twoBone',
  root,
  hinge,
  tip,
  pole,
})
export const reach = <N extends string, const T extends string>(
  chain: TwoBone<N>,
  target: T,
  outside: OutsideReach = 'reject',
): Reach<N | T> => ({
  kind: 'reach',
  chain,
  target,
  outside,
})
export type ConstraintStep = Readonly<{
  index: number
  kind: 'reach'
  after: readonly number[]
  reads: readonly string[]
  writes: readonly string[]
}>
export type ConstraintResult = Readonly<{ index: number; kind: 'reach' }> & ReachState

function fault(code: string, path: SourcePath, context: ErrorContext): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}

/** Resolve references and partition a subtree once, in parent-before-child
 * order. Children inherit their closest solved ancestor's rigid transform. */
export function prepareConstraints(
  declarations: readonly Constraint[],
  rows: Map<string, number>,
  parents: Int32Array,
  order: readonly string[],
  context: ProjectionContext,
) {
  function lookup(id: string, path: SourcePath) {
    const row = rows.get(id)
    return row === undefined ? fault('animation.joint', path, { id }) : row
  }
  const operators = declarations.map(({ chain, target, outside, projection }, index) => {
    const path = ['constraints', index],
      data = [...path, 'chain']
    const root = lookup(chain.root, [...data, 'root'])
    const hinge = lookup(chain.hinge, [...data, 'hinge'])
    const tip = lookup(chain.tip, [...data, 'tip'])
    for (const [child, parent, key] of [
      [hinge, root, 'hinge'],
      [tip, hinge, 'tip'],
    ] as const)
      if (parents[child] !== parent)
        fault('animation.chain', [...data, key], {
          joint: order[child],
          expected: order[parent],
          actual: order[parents[child]] ?? null,
        })
    const goal = lookup(target, [...path, 'target'])
    const pole = unitAxis(chain.pole, [...data, 'pole'])
    const mask = new Uint8Array(order.length)
    const groups: number[][] = [[], [], [], []]
    const writes: string[] = []
    for (let i = root; i < order.length; i++) {
      const group = i === root ? 1 : i === hinge ? 2 : i === tip ? 3 : (mask[parents[i]] ?? 0)
      if (!group) continue
      mask[i] = group
      groups[group].push(i)
      writes.push(order[i])
    }
    const linked: ChainRows = {
      root,
      hinge,
      tip,
      pole,
      path,
      upper: Int32Array.from(groups[1]),
      lower: Int32Array.from(groups[2]),
      end: Int32Array.from(groups[3]),
    }
    return {
      index,
      surface: projection && prepareProjection(projection, index, linked, context),
      name: chain.root,
      mask,
      goal,
      linked,
      outside,
      reads: [chain.root, chain.hinge, chain.tip, target],
      writes,
    }
  })
  const after = new Map<string, string[]>()
  const byRoot = new Map<string, (typeof operators)[number]>()
  for (const op of operators) {
    const before: string[] = []
    for (const other of operators) {
      // A second solve beginning at the same pivot or the first hinge
      // would displace the tip we just promised to place.
      if (
        other.index < op.index &&
        (other.linked.root === op.linked.root ||
          other.linked.hinge === op.linked.root ||
          op.linked.hinge === other.linked.root ||
          (declarations[other.index].projection?.alignment && other.linked.tip === op.linked.root) ||
          (declarations[op.index].projection?.alignment && op.linked.tip === other.linked.root))
      ) {
        fault('animation.constraintConflict', [...op.linked.path, 'chain', 'root'], {
          first: other.index,
        })
      }
      if (other.mask[op.goal] || (other !== op && other.mask[op.linked.root])) before.push(other.name)
    }
    after.set(op.name, before)
    byRoot.set(op.name, op)
  }
  let ids: string[]
  try {
    ids = executionOrder(after)
  } catch (error) {
    if (!(error instanceof DependencyCycle)) throw error
    const cycle = error.cycle.map((name) => byRoot.get(name)!.index)
    const edge =
      cycle.find((index, i) => operators[cycle[i + 1]]?.mask[operators[index].goal]) ?? cycle[0]
    fault('animation.constraintCycle', ['constraints', edge, 'target'], { cycle })
  }
  const steps: ConstraintStep[] = []
  const run = ids.map((name) => {
    const { index, goal, linked, outside, reads, writes, surface } = byRoot.get(name)!
    steps.push({
      index,
      kind: 'reach',
      reads,
      writes,
      after: after.get(name)!.map((prior) => byRoot.get(prior)!.index),
    })
    return { index, goal, linked, outside, surface }
  })
  function apply(
    frame: Transforms,
    values: Float64Array,
    trace?: ConstraintResult[],
    contacts?: ContactSample[],
  ) {
    for (let i = 0; i < run.length; i++) {
      const { goal, index, linked, outside, surface } = run[i]
      const guide = position(frame, goal)
      const contact = surface?.project(guide, values)
      const result = solveChain(linked, frame, contact?.goal ?? guide, outside, !!trace)
      if (contact) {
        surface!.align(frame, contact.normal)
        contacts?.push(contact)
      }
      if (trace && result) trace.push({ index, kind: 'reach', ...result })
    }
  }
  return { steps, apply }
}
