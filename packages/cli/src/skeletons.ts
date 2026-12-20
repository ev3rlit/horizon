import { z } from 'zod'
import { unitSchema } from './core.js'
import { skeletonRecipes } from './skeleton-authoring.js'
import {
  compileSkeletonResult,
  inspectSkeleton,
  skeletonSchema,
  type JointPose,
  type JointTransform,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Source } from './input.js'
import { locationSchema } from './locations.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'

const { kind, space, joints } = skeletonSchema.shape
const joint = joints.element
const { id } = joint.shape
const transform = z.strictObject({
  position: z.tuple([z.number(), z.number(), z.number()]),
  rotation: z.tuple([z.number(), z.number(), z.number(), z.number()]),
}) satisfies z.ZodType<JointTransform>
const pose = z.strictObject({ space, joints: z.record(id, transform) }) satisfies z.ZodType<JointPose>
const summary = z.strictObject({
  space,
  joints: z.array(joint.pick({ id: true, parent: true })).nonempty(),
  order: z.array(id).nonempty(),
  inputs: z.array(
    z.strictObject({ id, unit: unitSchema, uses: z.array(locationSchema.shape.path).nonempty() }),
  ),
}) satisfies z.ZodType<ReturnType<typeof inspectSkeleton>>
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
  if (selected && !Object.hasOwn(plan.rest.joints, selected))
    reject('joint.missing', ['arguments', 'joint'], '관절 이름을 확인하세요.', { id: selected })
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
      args: sample.extend({ joint: id.optional() }),
      result: z.union([pose, transform.extend({ space, id })]),
      async run({ env }, args) {
        const { value } = await read(env, args, args.joint)
        if (!args.joint) return value
        return { space: value.space, id: args.joint, ...value.joints[args.joint] }
      },
    }),
  ],
}
