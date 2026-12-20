import { z } from 'zod'
import { space, spaceSchema } from './core-field.js'
import {
  controllerSchema,
  compileControllerResult,
  controllerResult,
  readController,
  radiusMeasure,
  slide,
  slideLimit,
  stop,
  removeObstacle,
  type Controller,
  type ObstaclePart,
} from './core-physics.js'
import { readFile, passThrough } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { overlaidSource } from './locations.js'
import { members, memberFile, radiusFile, partChange, replacement } from './obstacles.js'
import { orderedEditor, orderedOrigins } from './ordered-parts.js'
import { unwrap } from './protocol.js'
import { operation } from './registry.js'

const options = { response: z.enum(['stop', 'slide']).optional(), limit: slideLimit.optional() }
const response = (args: z.output<z.ZodObject<typeof options>>) =>
  args.response === 'stop' ? stop() : slide(args.limit)

function build(
  base: Pick<Controller, 'id' | 'space' | 'radius' | 'response'>,
  ...parts: ObstaclePart[][]
) {
  const input = unwrap(controllerResult(base.id, base.space, base.radius, base.response, ...parts))
  return unwrap(compileControllerResult(input)).ir
}
export const controllerRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare a disc, response and optional obstacles, then link the complete controller',
    args: z.strictObject({
      space: spaceSchema.shape.id,
      unit: spaceSchema.shape.unit,
      radius: radiusFile,
      ...options,
      with: memberFile.optional(),
      passThrough,
    }),
    conditions: [{ when: 'response', is: 'stop', then: { exclude: ['limit'] } }],
    result: controllerSchema,
    async run({ env, command }, args) {
      const files = comparisonInputs(env)
      const radius = await readOperand(files, args.radius, 'radius')
      const base = {
        id: command.resource.id!,
        space: space(args.space, args.unit),
        radius: radius.interpret(radiusMeasure.parse),
        response: response(args),
      }
      const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
      const parts = extra ? members.read(extra) : []
      const main = overlaidSource(radius.diagnose, ['radius'], radius.diagnose)
      return located(orderedOrigins('parts', radius, 0, false, extra, main), () => build(base, parts))
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Edit obstacles, change the radius or replace the collision response and relink',
    args: z.strictObject({
      ...source,
      ...partChange,
      radius: radiusFile.optional(),
      ...options,
      passThrough,
    }),
    conditions: [
      {
        when: 'remove',
        then: { exclude: ['with', 'replace', 'radius', 'response'] },
        otherwise: { oneOf: ['with', 'replace', 'radius', 'response'] },
      },
      { when: 'response', is: 'slide', otherwise: { exclude: ['limit'] } },
    ],
    result: controllerSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      const base = doc.interpret(readController)
      if (args.radius) {
        const extra = await readOperand(files, args.radius, 'radius')
        const radius = extra.interpret(radiusMeasure.parse)
        return located(overlaidSource(doc.diagnose, ['radius'], extra.diagnose), () =>
          build({ ...base, radius }, base.parts),
        )
      }
      if (args.response)
        return located(doc.diagnose, () => build({ ...base, response: response(args) }, base.parts))
      return orderedEditor<ObstaclePart, Controller>({
        read: members.read,
        compile: (_name, parts, added) => build(base, parts, added),
        field: 'obstacle',
        replace: replacement,
        remove: removeObstacle,
      }).compose(files, args, doc, base)
    },
  }),
]
