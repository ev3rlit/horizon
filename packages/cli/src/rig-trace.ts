import { z } from 'zod'
import { measureResult, measureSchema, quantity, quantitySchema, type Result } from './core.js'
import { skeletonSchema, type RigPlan } from './core-animation.js'
import { located, readOperand, type SourceDocument } from './input.js'
import {
  constraintResult,
  contactSample,
  jointId,
  jointTransform,
  requireJoint,
} from './joint-contracts.js'
import { elapsed } from './program.js'
import {
  checkCancelled,
  inputFile,
  ObservedFailure,
  text,
  unwrap,
  type Environment,
} from './protocol.js'

const limit = 4096
export const timeline = z
  .array(
    z.strictObject({
      at: z.union([text, z.number()]).describe('Elapsed seconds or duration'),
      driver: measureSchema.optional(),
    }),
  )
  .min(1)
  .max(limit)
export const timelineFile = inputFile('1–4096 samples in rig-timeline format (- for stdin)')
const clock = { time: z.number(), driver: quantitySchema.optional() }
const frame = jointTransform.extend(clock)
export const jointTrace = z.strictObject({
  space: skeletonSchema.shape.space,
  id: jointId,
  frames: z.array(frame).min(1).max(limit),
})

export const reachTimeline = z.strictObject({
  space: skeletonSchema.shape.space,
  index: constraintResult.shape.index,
  tip: jointId,
  target: jointId,
  frames: z
    .array(
      z.strictObject({
        ...clock,
        tip: jointTransform,
        result: constraintResult,
        contact: contactSample.optional(),
      }),
    )
    .min(1)
    .max(limit),
})
type LinkedRig = { doc: SourceDocument; plan: RigPlan }

async function readTimeline<T, F extends object>(
  env: Environment,
  { doc, plan }: LinkedRig,
  file: string,
  read: (time: number, driver?: z.output<typeof quantitySchema>) => Result<T>,
  select: (item: T) => F,
) {
  const input = await readOperand(env, file, 'timeline')
  checkCancelled(env.signal)
  const rows = input.interpret(timeline.parse)
  const frames: (F & { time: number; driver?: z.output<typeof quantitySchema> })[] = []
  const initial = plan.driver ? quantity(plan.driver.unit, plan.driver.stops[0]) : undefined
  for (const [i, row] of rows.entries()) {
    // Yield to an SDK abort or a process signal during a long trace.
    if (env.signal && i > 0 && i % 128 === 0) await new Promise<void>((done) => setTimeout(done, 0))
    checkCancelled(env.signal)
    const time = located(input.diagnose, () => elapsed(String(row.at), undefined, [i, 'at']))
    const driver = row.driver
      ? located(
          input.diagnoseWith((path) => [i, 'driver', ...path]),
          () => unwrap(measureResult(row.driver)),
        )
      : initial
    const sample = located(
      (error) => {
        if (error.path[0] === 'driver') return input.diagnoseWith((path) => [i, ...path])(error)
        if (error.path[0] === 'time') return input.diagnoseWith(() => [i, 'at'])(error)
        return doc.diagnose(error)
      },
      () => {
        const result = read(time, driver)
        if (!result.ok)
          throw new ObservedFailure(result.error, { sample: i, time, ...(driver && { driver }) })
        return result.value
      },
    )
    frames.push({ time, ...(driver && { driver }), ...select(sample) })
  }
  return frames
}

/** One compiled plan and one private buffer per request. Only the selected
 * transform is copied out before the next successful read replaces the buffer. */
export async function traceJoint(
  env: Environment,
  linked: LinkedRig,
  { joint, timeline: file }: { joint: string; timeline: string },
) {
  const { plan } = linked
  requireJoint(plan.rest, joint)
  const buffer = plan.createBuffer()
  const slot = buffer.order.indexOf(joint)
  const p = slot * 3,
    q = slot * 4
  const frames = await readTimeline(
    env,
    linked,
    file,
    (time, driver) => plan.readInto(buffer, time, driver),
    ({ positions, rotations }) => ({
      position: [positions[p], positions[p + 1], positions[p + 2]],
      rotation: [rotations[q], rotations[q + 1], rotations[q + 2], rotations[q + 3]],
    }),
  )
  return { space: buffer.space, id: joint, frames }
}

export async function traceReach(env: Environment, linked: LinkedRig, file: string, index: number) {
  const { plan } = linked
  const {
    chain: { tip },
    target,
  } = plan.ir.constraints![index]
  const frames = await readTimeline(env, linked, file, plan.trace, ({ pose, constraints, contacts }) => {
    // Results follow execution order and only projected constraints have
    // contacts. Both sets retain the declaration index as their common key.
    const result = constraints.find((row) => row.index === index)!
    const contact = contacts?.find((row) => row.index === index)
    return { tip: pose.joints[tip], result, ...(contact && { contact }) }
  })
  return { space: plan.rest.space, index, tip, target, frames }
}
