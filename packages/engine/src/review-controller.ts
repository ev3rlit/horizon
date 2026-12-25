import { z } from 'zod'
import { sourceSpanSchema, type SourceSpan } from './diagnostics.js'
import { walkData } from './declarations.js'
import { pointSchema } from './field/scalar.js'
import { attempt, err, issue, type Result, type SourcePath } from './result.js'
import { quantitySchema } from './units/index.js'
import {
  controllerSchema,
  inspectController,
  moveQuerySchema,
  type ControllerPlan,
  type Movement,
} from './physics/index.js'

const { id, space, response } = controllerSchema.shape
const xy = pointSchema.omit({ space: true })
const distance = z.number().nonnegative()
const radius = quantitySchema.extend({ unit: space.shape.unit, value: z.number().positive() })

// One contract for raw paths and text spans. No consumer needs to infer
// the effective source by looking for the first occurrence of a name.
function shapes<S extends z.ZodType>(source: S) {
  const contact = z.strictObject({
    id,
    source,
    normal: z.tuple([z.number(), z.number()]),
    point: pointSchema,
  })
  const collision = z.strictObject({
    fraction: z.number().min(0).max(1),
    position: pointSchema,
    contacts: z.array(contact).nonempty(),
  })
  const leg = moveQuerySchema.extend({ distance, hit: collision.optional() })
  const movement = z.strictObject({
    state: z.enum(['arrived', 'slid', 'blocked', 'limit']),
    position: pointSchema,
    distance,
    legs: z.array(leg),
  })
  const controller = z.strictObject({
    id,
    space,
    radius,
    response,
    obstacles: z.array(
      z.union([
        z.strictObject({
          id,
          source,
          kind: z.literal('post'),
          center: xy,
          radius: z.number().positive(),
        }),
        z.strictObject({ id, source, kind: z.enum(['block', 'enclosure']), min: xy, max: xy }),
      ]),
    ),
    steps: z.array(
      z.strictObject({
        id,
        kind: z.enum(['add', 'replace', 'remove']),
        source,
        previous: source.optional(),
      }),
    ),
  })
  return { controller, collision, movement }
}

const raw = shapes(sourceSpanSchema.shape.source)
export const controllerSummarySchema = raw.controller satisfies z.ZodType<
  ReturnType<typeof inspectController>
>
export const collisionSchema = raw.collision
export const movementSchema = raw.movement satisfies z.ZodType<Movement>
const located = shapes(sourceSpanSchema)
export const controllerReviewSchema = located.controller.extend({
  movement: located.movement.optional(),
})
export type ControllerReview = z.infer<typeof controllerReviewSchema>
export type MoveQuery = z.infer<typeof moveQuerySchema>
const request = z.strictObject({ move: moveQuerySchema })

export function traceController(
  plan: ControllerPlan,
  span: (path: SourcePath) => SourceSpan,
  move?: Movement,
): ControllerReview {
  const { steps, obstacles, ...summary } = inspectController(plan)
  const result: ControllerReview = {
    ...summary,
    steps: steps.map(({ kind, id, source, previous }) => ({
      kind,
      id,
      source: span(source),
      ...(previous && { previous: span(previous) }),
    })),
    obstacles: obstacles.map(({ source, ...body }) => ({ ...body, source: span(source) })),
  }
  if (move)
    result.movement = {
      ...move,
      legs: move.legs.map(({ hit, ...leg }) =>
        hit
          ? {
              ...leg,
              hit: {
                ...hit,
                contacts: hit.contacts.map(({ source, normal, ...contact }) => ({
                  ...contact,
                  source: span(source),
                  normal: [...normal] as [number, number],
                })),
              },
            }
          : leg,
      ),
    }
  return result
}

/** Request paths are separate from the declaration. The optional obstacle
 * address remains in the context so each host can attach both documents. */
export function reviewMovement(plan: ControllerPlan, move: MoveQuery): Result<Movement> {
  const parsed = attempt(
    () => {
      const input = { move }
      walkData(input, { numbers: 'schema' })
      return request.parse(input).move
    },
    'validation',
    'review.move',
  )
  if (!parsed.ok) return parsed
  const r = plan.move(parsed.value.from, parsed.value.to)
  return r.ok ? r : err(issue(r.error.code, { ...r.error, path: ['move', ...r.error.path] }))
}
