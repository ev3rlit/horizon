import { z } from 'zod'
import { measureResult, measureSchema, quantity, quantitySchema } from './core.js'
import { skeletonSchema, type RigPlan } from './core-animation.js'
import { located, readOperand, type SourceDocument } from './input.js'
import { jointId, jointTransform, requireJoint } from './joint-contracts.js'
import { elapsed } from './program.js'
import { checkCancelled, ObservedFailure, text, unwrap, type Environment } from './protocol.js'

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
const frame = jointTransform.extend({ time: z.number(), driver: quantitySchema.optional() })
export const jointTrace = z.strictObject({
  space: skeletonSchema.shape.space,
  id: jointId,
  frames: z.array(frame).min(1).max(limit),
})

/** One compiled plan and one private buffer per request. Only the selected
 * transform is copied out before the next successful read replaces the buffer. */
export async function traceJoint(
  env: Environment,
  { doc, plan }: { doc: SourceDocument; plan: RigPlan },
  { joint, timeline: file }: { joint: string; timeline: string },
) {
  requireJoint(plan.rest, joint)
  const input = await readOperand(env, file, 'timeline')
  checkCancelled(env.signal)
  const rows = input.interpret(timeline.parse)
  const buffer = plan.createBuffer()
  const slot = buffer.order.indexOf(joint)
  const frames: z.output<typeof frame>[] = []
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
        const result = plan.readInto(buffer, time, driver)
        if (!result.ok)
          throw new ObservedFailure(result.error, { sample: i, time, ...(driver && { driver }) })
        return result.value
      },
    )
    const p = slot * 3,
      q = slot * 4
    const { positions, rotations } = sample
    frames.push({
      time,
      ...(driver && { driver }),
      position: [positions[p], positions[p + 1], positions[p + 2]],
      rotation: [rotations[q], rotations[q + 1], rotations[q + 2], rotations[q + 3]],
    })
  }
  return { space: buffer.space, id: joint, frames }
}
