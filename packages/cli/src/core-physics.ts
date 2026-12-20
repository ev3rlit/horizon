// Public everlight-engine/physics surface only.
import { z } from 'zod'
import {
  controllerSchema,
  obstacles,
  block,
  slide,
  type Obstacle,
  type ObstaclePart,
  type Controller,
} from '../../../src/engine/physics/index.js'
import { space, point } from './core-field.js'
import { memberFor, variant } from './schema-variants.js'

export { controllerSchema, obstacles, block, slide, type ObstaclePart, type Controller }
export {
  compileControllerResult,
  controllerResult,
  inspectController,
  moveQuerySchema,
  post,
  enclosure,
  stop,
  removeObstacle,
  replaceObstacle,
  type Contact,
  type ControllerPlan,
  type Movement,
  type Response,
} from '../../../src/engine/physics/index.js'

// Recover nested public members by example. The controller compiler checks
// measure dimensions and point spaces once all ordered edits are known.
const origin = point(space('Deck', 'm'), 0, 0)
export const obstacleList = controllerSchema.shape.parts as z.ZodArray<z.ZodType<ObstaclePart>>
export const obstacle = memberFor(
  obstacleList.element,
  block('screen', origin, origin),
) as z.ZodType<Obstacle>
export const obstacleGroup = variant(obstacleList.element, obstacles())
export const slideLimit = variant(controllerSchema.shape.response, slide()).shape.limit
export const radiusMeasure = controllerSchema.shape.radius as z.ZodType<Controller['radius']>
export function readController(value: unknown) {
  return controllerSchema.parse(value) as Controller
}
