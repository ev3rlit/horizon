import { z } from 'zod'
import { pointSchema, type Point } from './core-field.js'
import { controllerSchema, type Contact, type Movement } from './core-physics.js'
import { collision, movement, prepareController } from './controller-plan.js'
import { passThrough, runFile } from './contracts.js'
import { comparisonInputs, readOperand, source } from './input.js'
import { locationSchema } from './locations.js'
import { checkCancelled, inputFile, ObservedFailure } from './protocol.js'
import { operation } from './registry.js'

const limit = 4096
export const waypoints = z.array(pointSchema).min(2).max(limit)
const { state, distance, position } = movement.shape
const stepSchema = z.strictObject({ target: pointSchema, movement })
export const controllerRoute = z.strictObject({
  id: controllerSchema.shape.id,
  origin: pointSchema,
  steps: z
    .array(stepSchema)
    .min(1)
    .max(limit - 1),
  distance,
  position,
})
const impact = collision.shape.contacts.element.extend({ step: z.uint32(), leg: z.uint32() })
const states = z
  .array(state)
  .min(1)
  .max(limit - 1)
const contacts = z.array(impact)
type Impact = Contact & { step: number; leg: number }

export const simulateController = operation({
  ...runFile,
  verb: 'simulate',
  summary: 'Follow absolute targets from the previous reached position in a single controller plan',
  args: z.strictObject({
    ...source,
    passThrough,
    input: inputFile('2–4096 points in waypoints format, starting with the origin (- for stdin)'),
    emit: z.enum(['route', 'position', 'positions', 'distance', 'states', 'contacts']).optional(),
  }),
  result: z.union([controllerRoute, position, distance, waypoints, states, contacts]),
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const { doc, plan } = await prepareController(files, args)
    const input = await readOperand(files, args.input, 'input')
    const points = input.interpret(waypoints.parse)
    const origin = points[0]
    const emit = args.emit ?? 'route'
    // Keep only the requested projection. A slide can have many legs,
    // and simultaneous contacts may refer to several obstacles.
    const steps: { target: Point; movement: Movement }[] = []
    const reached: Point[] = [origin]
    const status: Movement['state'][] = []
    const impacts: Impact[] = []
    let current: Point = origin
    let length = 0
    for (let i = 1; i < points.length; i++) {
      const step = i - 1
      if (env.signal && step > 0 && step % 128 === 0)
        await new Promise<void>((done) => setTimeout(done, 0))
      checkCancelled(env.signal)
      const target = points[i]
      const moved = plan.move(current, target)
      if (!moved.ok) {
        const { error } = moved
        const primary = input.diagnoseWith(([side, ...path]) => [side === 'from' ? step : i, ...path])(
          error,
        )
        const address = locationSchema.shape.source.safeParse(error.context.source)
        const related = address.success ? doc.diagnoseWith(() => address.data)(error) : []
        throw new ObservedFailure(error, { step }, [...primary, ...related])
      }
      const movement = moved.value
      current = movement.position
      length += movement.distance
      switch (emit) {
        case 'route':
          steps.push({ target, movement })
          break
        case 'positions':
          reached.push(current)
          break
        case 'states':
          status.push(movement.state)
          break
        case 'contacts':
          for (const [leg, segment] of movement.legs.entries())
            for (const contact of segment.hit?.contacts ?? []) impacts.push({ step, leg, ...contact })
      }
    }
    switch (emit) {
      case 'position':
        return current
      case 'distance':
        return length
      case 'positions':
        return reached
      case 'states':
        return status
      case 'contacts':
        return impacts
      case 'route':
        return { id: plan.ir.id, origin, steps, distance: length, position: current }
    }
  },
})
