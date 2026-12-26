import { z } from 'zod'
import { freeze } from './data'

/** Validates the lowered field, including its acyclic value and position dependencies. */
const width = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
const stepSchema = z
  .strictObject({
    op: z.string().min(1),
    width: z.union([z.literal(0), width]),
    args: z.array(z.int().nonnegative()).readonly(),
    at: z.int().min(-1),
    values: z.json().optional(),
  })
  .readonly()
export const fieldRecordSchema = z
  .strictObject({
    program: z
      .strictObject({ steps: z.array(stepSchema).min(1).readonly(), result: z.int().nonnegative() })
      .readonly(),
    width,
    range: z.tuple([z.number(), z.number()]).readonly(),
    unit: z.string().nullable(),
    space: z.enum(['world', 'world-xz']),
    sampling: z.number().nonnegative(),
    area: z.tuple([z.number(), z.number(), z.number(), z.number()]).readonly().nullable(),
  })
  .superRefine(({ program: { steps, result }, width, range }, ctx) => {
    if (range[0] >= range[1])
      ctx.addIssue({ code: 'custom', path: ['range'], message: 'Expected a rising range' })
    if (steps[result]?.width !== width)
      ctx.addIssue({
        code: 'custom',
        path: ['program', 'result'],
        message: 'Invalid result width or index',
      })
    for (const [index, step] of steps.entries()) {
      freeze(step.values)
      if (
        step.args.some((a) => a >= index || !steps[a].width) ||
        (step.at !== -1 && (step.at >= index || steps[step.at].width !== 0)) ||
        (step.width === 0) !== ['place.shift', 'place.drape'].includes(step.op)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['program', 'steps', index],
          message: 'Expected references to earlier values and positions',
        })
    }
  })
  .readonly()
export type FieldRecord = z.output<typeof fieldRecordSchema>
