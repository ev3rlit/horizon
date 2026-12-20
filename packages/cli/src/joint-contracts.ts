import { z } from 'zod'
import { unitSchema } from './core.js'
import {
  skeletonSchema,
  constraintSchema,
  type ContactSample,
  type ConstraintResult,
  type ConstraintStep,
  type JointPose,
  type JointTransform,
  type inspectSkeleton,
  type inspectRig,
} from './core-animation.js'
import { locationSchema } from './locations.js'
import { blendSummary } from './track-contracts.js'
import { reject } from './protocol.js'

const { space, joints } = skeletonSchema.shape
const joint = joints.element
const { id } = joint.shape
export { id as jointId }
export const jointTransform = z.strictObject({
  position: z.tuple([z.number(), z.number(), z.number()]),
  rotation: z.tuple([z.number(), z.number(), z.number(), z.number()]),
}) satisfies z.ZodType<JointTransform>
export const jointPose = z.strictObject({
  space,
  joints: z.record(id, jointTransform),
}) satisfies z.ZodType<JointPose>
export const jointReading = z.union([jointPose, jointTransform.extend({ space, id })])

export function requireJoint(rest: JointPose, selected?: string) {
  if (selected && !Object.hasOwn(rest.joints, selected))
    reject('joint.missing', ['arguments', 'joint'], '관절 이름을 확인하세요.', { id: selected })
}

export function selectJoint(value: JointPose, selected?: string) {
  if (!selected) return value
  return { space: value.space, id: selected, ...value.joints[selected] }
}

export const skeletonSummary = z.strictObject({
  space,
  joints: z.array(joint.pick({ id: true, parent: true })).nonempty(),
  order: z.array(id).nonempty(),
  inputs: z.array(
    z.strictObject({ id, unit: unitSchema, uses: z.array(locationSchema.shape.path).nonempty() }),
  ),
}) satisfies z.ZodType<ReturnType<typeof inspectSkeleton>>

const constraintIndex = z.int().nonnegative()
const constraintKey = z.strictObject({ index: constraintIndex, kind: constraintSchema.shape.kind })
const constraintStep = constraintKey.extend({
  after: z.array(constraintIndex),
  reads: z.array(id),
  writes: z.array(id),
}) satisfies z.ZodType<ConstraintStep>
export const constraintResult = constraintKey.extend({
  status: z.enum(['reached', 'clamped']),
  minimum: z.number().nonnegative(),
  maximum: z.number().nonnegative(),
  distance: z.number().nonnegative(),
  residual: z.number().nonnegative(),
}) satisfies z.ZodType<ConstraintResult>
const vector = jointTransform.shape.position
export const contactSample = z.strictObject({
  index: constraintIndex,
  position: vector,
  normal: vector,
  clearance: z.number().nonnegative(),
  goal: vector,
}) satisfies z.ZodType<ContactSample>
export const constraintTrace = z.strictObject({
  steps: z.array(constraintStep),
  results: z.array(constraintResult),
})

export const rigSummary = skeletonSummary.omit({ inputs: true }).extend({
  bindings: z.array(
    skeletonSummary.shape.inputs.element.extend({
      channels: z.array(locationSchema.shape.path).nonempty(),
    }),
  ),
  duration: blendSummary.shape.duration,
  driver: blendSummary.pick({ unit: true, stops: true }).nullable(),
}) satisfies z.ZodType<ReturnType<typeof inspectRig>>
