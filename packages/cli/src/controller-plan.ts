import { z } from 'zod'
import { quantitySchema } from './core.js'
import { pointSchema } from './core-field.js'
import {
  compileControllerResult,
  controllerSchema,
  inspectController,
  moveQuerySchema,
  type ControllerPlan,
  type Movement,
} from './core-physics.js'
import { editSchemas, locateEdits, sourceSpan } from './declaration-edits.js'
import { located, readOperand, readSource, type Source, type SourceDocument } from './input.js'
import { locationSchema } from './locations.js'
import { unwrap, type Environment } from './protocol.js'

const { id, space, response } = controllerSchema.shape
const address = locationSchema.shape.source
const xy = pointSchema.omit({ space: true })
const distance = z.number().nonnegative()
const edits = editSchemas(id)

function colliders<S extends z.ZodType>(source: S) {
  return z.array(
    z.union([
      z.strictObject({ id, source, kind: z.literal('post'), center: xy, radius: z.number().positive() }),
      z.strictObject({ id, source, kind: z.enum(['block', 'enclosure']), min: xy, max: xy }),
    ]),
  )
}
function pathShapes<S extends z.ZodType>(source: S) {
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
  return { collision, movement }
}
export const { collision, movement } = pathShapes(address)
const radius = quantitySchema.extend({ unit: space.shape.unit, value: z.number().positive() })
export const controllerSummary = z.strictObject({
  id,
  space,
  radius,
  response,
  obstacles: colliders(address),
  steps: edits.steps,
}) satisfies z.ZodType<ReturnType<typeof inspectController>>
export const locatedController = controllerSummary.extend({
  obstacles: colliders(sourceSpan),
  steps: edits.locatedSteps,
  movement: pathShapes(sourceSpan).movement.optional(),
})

export async function prepareController(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: doc.interpret((raw) => unwrap(compileControllerResult(raw))) }
}
export async function controllerInput(
  env: Environment,
  file: string,
  doc: SourceDocument,
  plan: ControllerPlan,
) {
  const input = await readOperand(env, file, 'input')
  function read<T>(fn: () => T) {
    return located((error) => {
      const primary = input.diagnose(error)
      if (error.code !== 'controller.overlap') return primary
      const related = address.safeParse(error.context.source)
      if (!related.success) return primary
      return [...primary, ...doc.diagnoseWith(() => related.data)(error)]
    }, fn)
  }
  function pair() {
    return moveQuerySchema.parse(input.value)
  }
  return {
    open: () => read(() => unwrap(plan.open(pointSchema.parse(input.value)))),
    cast: () =>
      read(() => {
        const { from, to } = pair()
        return unwrap(plan.cast(from, to))
      }),
    move: () =>
      read(() => {
        const { from, to } = pair()
        return unwrap(plan.move(from, to))
      }),
  }
}
export function traceController(doc: SourceDocument, plan: ControllerPlan, path?: Movement) {
  return {
    ...inspectController(plan),
    steps: locateEdits(doc, plan.steps),
    obstacles: locateEdits(doc, plan.obstacles),
    ...(path && {
      movement: {
        ...path,
        legs: path.legs.map((leg) =>
          leg.hit ? { ...leg, hit: { ...leg.hit, contacts: locateEdits(doc, leg.hit.contacts) } } : leg,
        ),
      },
    }),
  }
}
