import { z } from 'zod'
import { controllerSchema, inspectController } from './core-physics.js'
import { obstacleAccess } from './obstacles.js'
import { controllerRoute, simulateController, waypoints } from './controller-route.js'
import { controllerRecipes } from './controller-authoring.js'
import {
  controllerSummary,
  locatedController,
  prepareController,
  controllerInput,
  traceController,
  collision,
  movement,
} from './controller-plan.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { inputFile } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { id, kind } = controllerSchema.shape
const { obstacles, radius, steps, response } = controllerSummary.shape
const { state, position, distance, legs } = movement.shape
const subject = z.strictObject({ ...source, passThrough })
const input = inputFile('A movement request with from and to points (- for stdin)')
export const controllers: Resource = {
  kind: 'controller',
  aliases: ['controllers'],
  identifier: id,
  suggestions: { remove: obstacleAccess.identifiers },
  summary: 'Planar movement of a disc through static obstacles',
  schemas: {
    controller: controllerSchema,
    'controller-plan': controllerSummary,
    movement,
    collision,
    waypoints,
    'controller-route': controllerRoute,
  },
  operations: [
    ...controllerRecipes,
    simulateController,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the coordinate space, radii, obstacle edits and clearance',
      args: subject,
      result: z.union([
        controllerSchema,
        z.strictObject({
          valid: z.literal(true),
          id,
          radius,
          response,
          obstacles: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const { plan } = await prepareController(env, args)
        return args.passThrough
          ? plan.ir
          : {
              valid: true,
              id: plan.ir.id,
              radius: plan.radius,
              response: plan.ir.response,
              obstacles: plan.obstacles.length,
            }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Keep the editable controller or select effective obstacles, radius, response or history',
      args: subject.extend({
        emit: z.enum(['ir', 'obstacles', 'radius', 'response', 'steps']).optional(),
      }),
      result: z.union([controllerSchema, obstacles, radius, response, steps]),
      async run({ env }, args) {
        const { plan } = await prepareController(env, args)
        return args.emit === 'response' ? plan.ir.response : plan[args.emit ?? 'ir']
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Inspect a controller with optional movement or custom readouts',
      args: subject.extend({ input: input.optional(), inspector: inspectorInput }),
      conditions: [{ when: 'input', then: { exclude: ['inspector'] } }],
      result: z.strictObject({
        kind,
        controller: controllerSummary,
        movement: movement.optional(),
        inspection: evaluatedInspection.optional(),
      }),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { doc, plan } = await prepareController(files, args)
        const controller = inspectController(plan)
        return {
          kind: plan.ir.kind,
          controller,
          ...(args.input && { movement: (await controllerInput(files, args.input, doc, plan)).move() }),
          ...(args.inspector && { inspection: await inspectSummary(files, args.inspector, controller) }),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      positional: ['op'],
      summary:
        'Check a point (open), find first contact (cast) or follow the full motion (move, default)',
      args: subject.extend({
        op: z.enum(['open', 'cast', 'move']).optional(),
        input: inputFile('A point for open, or a from/to pair for cast and move (- for stdin)'),
        emit: z.enum(['movement', 'state', 'position', 'distance', 'legs']).optional(),
      }),
      conditions: [
        { when: 'op', is: 'open', then: { exclude: ['emit'] } },
        { when: 'op', is: 'cast', then: { exclude: ['emit'] } },
      ],
      result: z.union([movement, collision.nullable(), z.boolean(), state, position, distance, legs]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { doc, plan } = await prepareController(files, args)
        const request = await controllerInput(files, args.input, doc, plan)
        if (args.op === 'open') return request.open()
        if (args.op === 'cast') return request.cast()
        const moved = request.move()
        return !args.emit || args.emit === 'movement' ? moved : moved[args.emit]
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Locate active obstacles, previous edits and each contact of a movement',
      args: subject.extend({ input: input.optional() }),
      result: locatedController,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { doc, plan } = await prepareController(files, args)
        const path = args.input
          ? (await controllerInput(files, args.input, doc, plan)).move()
          : undefined
        return traceController(doc, plan, path)
      },
    }),
  ],
}
