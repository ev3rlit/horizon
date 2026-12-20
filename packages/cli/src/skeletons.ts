import { z } from 'zod'
import {
  jointPose as pose,
  jointId,
  jointReading,
  requireJoint,
  selectJoint,
  skeletonSummary as summary,
} from './joint-contracts.js'
import { skeletonRecipes } from './skeleton-authoring.js'
import { compileSkeletonResult, inspectSkeleton, skeletonSchema } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Source } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'

const { kind } = skeletonSchema.shape
const input = z.strictObject({ ...source, passThrough })
const sample = input.extend({
  pose: inputFile('Channel quantities from a clip or blend tree (default rest, - for stdin)').optional(),
})

async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileSkeletonResult(raw)))
  return { doc, plan }
}

async function names({ env, file }: IdentifierQuery) {
  if (!file || file === '-') return []
  return (await prepare(env, { file })).plan.order
}

// Keep the engine's pose prefix in the issue. Resolve only channel failures
// against the external document. A transform may overflow at its own step.
async function read(env: Environment, args: z.output<typeof sample>, selected?: string) {
  const files = comparisonInputs(env)
  const { doc, plan } = await prepare(files, args)
  requireJoint(plan.rest, selected)
  if (!args.pose) return { plan, value: plan.rest }
  const data = await readOperand(files, args.pose, 'pose')
  const poseSource = data.diagnoseWith((path) => (path[0] === 'pose' ? path.slice(1) : path))
  const value = located(
    (error) => (error.path[0] === 'pose' ? poseSource(error) : doc.diagnose(error)),
    () => unwrap(plan.read(data.value)),
  )
  return { plan, value }
}

const result = z.strictObject({ kind, skeleton: summary })
export const skeleton: Resource = {
  kind: 'skeleton',
  aliases: ['skeletons'],
  summary: 'Joint hierarchy evaluated in a named coordinate space with typed pose channels',
  schemas: { skeleton: skeletonSchema, 'skeleton-summary': summary, 'joint-pose': pose },
  suggestions: { joint: names },
  operations: [
    ...skeletonRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check parent links, axes, units and required pose inputs',
      args: input,
      result: z.union([skeletonSchema, summary.extend({ kind, valid: z.literal(true) })]),
      async run({ env }, args) {
        const { plan } = await prepare(env, args)
        return args.passThrough ? plan.ir : { valid: true, kind: plan.ir.kind, ...inspectSkeleton(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the checked hierarchy or its channel requirements',
      args: input.extend({ emit: z.enum(['skeleton', 'inputs', 'rest']).optional() }),
      result: z.union([skeletonSchema, summary.shape.inputs, pose]),
      async run({ env }, args) {
        const { plan } = await prepare(env, args)
        if (args.emit === 'inputs') return plan.inputs
        if (args.emit === 'rest') return plan.rest
        return plan.ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show evaluation order, channel uses and the rest or supplied pose',
      args: sample,
      result: z.union([result.extend({ rest: pose }), result.extend({ pose })]),
      async run({ env }, args) {
        const { plan, value } = await read(env, args)
        return {
          kind: plan.ir.kind,
          skeleton: inspectSkeleton(plan),
          ...(args.pose ? { pose: value } : { rest: value }),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read all joint transforms or one position and quaternion in skeleton space',
      args: sample.extend({ joint: jointId.optional() }),
      result: jointReading,
      async run({ env }, args) {
        const { value } = await read(env, args, args.joint)
        return selectJoint(value, args.joint)
      },
    }),
  ],
}
