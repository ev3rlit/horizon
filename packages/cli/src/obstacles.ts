import { z } from 'zod'
import { pointSchema } from './core-field.js'
import {
  controllerSchema,
  obstacle,
  obstacleGroup,
  obstacleList,
  moveQuerySchema,
  block,
  enclosure,
  post,
  obstacles,
  removeObstacle,
  replaceObstacle,
  radiusMeasure,
} from './core-physics.js'
import { readFile, passThrough } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type SourceDocument } from './input.js'
import { memberAccess } from './member-access.js'
import { prepareController } from './controller-plan.js'
import { orderedParts, editChoice } from './ordered-parts.js'
import { inputFile, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const id = controllerSchema.shape.id
export const members = orderedParts(obstacleList.element, obstacleList)
export const memberFile = inputFile('An obstacle, nested group, edit or ordered array (- for stdin)')
export const radiusFile = inputFile('A radius measure in the space unit (- for stdin)')
export const partChange = {
  with: memberFile.optional(),
  replace: inputFile('A replacement obstacle with an existing ID (- for stdin)').optional(),
  remove: id.optional(),
}
const pointFile = inputFile('A point in a named plane (- for stdin)')
async function readPoint(env: Environment, file: string, key: string) {
  return (await readOperand(env, file, key)).interpret(pointSchema.parse)
}
export function replacement(doc: SourceDocument) {
  return replaceObstacle(doc.interpret(obstacle.parse))
}
export const obstacleAccess = memberAccess({
  domain: 'controller',
  document: 'controller',
  scope: 'obstacle',
  schema: obstacle,
  prepare: prepareController,
  active: (plan) => plan.obstacles,
})
export const obstacleResource: Resource = {
  kind: 'obstacle',
  aliases: ['obstacles'],
  identifier: id,
  summary: 'A solid post or rectangle, or an enclosing rectangle',
  schemas: { obstacle, 'obstacle-part': members.schema },
  identifiers: obstacleAccess.identifiers,
  operations: [
    ...obstacleAccess.operations,
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      summary: 'Use two corners for a block or enclosure, or a center and a measured radius for a post',
      args: z.strictObject({
        shape: z.enum(['post', 'block', 'enclosure']),
        min: pointFile.optional(),
        max: pointFile.optional(),
        center: pointFile.optional(),
        radius: radiusFile.optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'shape',
          is: 'post',
          then: { require: ['center', 'radius'], exclude: ['min', 'max'] },
          otherwise: { require: ['min', 'max'], exclude: ['center', 'radius'] },
        },
      ],
      result: obstacle,
      async run({ env, command }, args) {
        const files = comparisonInputs(env)
        const name = command.resource.id!
        if (args.shape === 'post') {
          const center = await readPoint(files, args.center!, 'center')
          const radius = await readOperand(files, args.radius!, 'radius')
          return post(name, center, radius.interpret(radiusMeasure.parse))
        }
        const min = await readPoint(files, args.min!, 'min')
        const max = await readPoint(files, args.max!, 'max')
        return args.shape === 'enclosure' ? enclosure(name, min, max) : block(name, min, max)
      },
    }),
  ],
}
export const obstacleGroups: Resource = {
  kind: 'obstacle-group',
  aliases: ['obstacle-groups'],
  summary: 'Reusable ordered obstacle edits linked only with a complete controller',
  schemas: { 'obstacle-group': obstacleGroup },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Group one obstacle, edit or ordered list without resolving other groups',
      args: z.strictObject({ with: memberFile, passThrough }),
      result: obstacleGroup,
      async run({ env }, args) {
        return obstacles(members.read(await readOperand(env, args.with, 'with')))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append declarations or record a replacement or removal for later linking',
      args: z.strictObject({ ...source, ...partChange, passThrough }),
      conditions: editChoice,
      result: obstacleGroup,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { parts } = (await readSource(files, args)).interpret(obstacleGroup.parse)
        if (args.remove) return obstacles(parts, removeObstacle(args.remove))
        if (args.replace)
          return obstacles(parts, replacement(await readOperand(files, args.replace, 'replace')))
        return obstacles(parts, members.read(await readOperand(files, args.with!, 'with')))
      },
    }),
  ],
}
export const moveQueries: Resource = {
  kind: 'move-query',
  aliases: ['move-queries'],
  summary: 'A reusable origin and target for a disc sweep',
  schemas: { 'move-query': moveQuerySchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Pair two named points to cast or move with a controller',
      args: z.strictObject({ from: pointFile, to: pointFile, passThrough }),
      result: moveQuerySchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        return {
          from: await readPoint(files, args.from, 'from'),
          to: await readPoint(files, args.to, 'to'),
        }
      },
    }),
  ],
}
