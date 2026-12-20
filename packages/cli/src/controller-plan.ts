import { traceController as trace } from './core.js'
export {
  controllerSummarySchema as controllerSummary,
  controllerReviewSchema as locatedController,
  movementSchema as movement,
  collisionSchema as collision,
} from './core.js'
import { pointSchema } from './core-field.js'
import {
  compileControllerResult,
  moveQuerySchema,
  type ControllerPlan,
  type Movement,
} from './core-physics.js'
import { located, readOperand, readSource, type Source, type SourceDocument } from './input.js'
import { locationSchema } from './locations.js'
import { unwrap, type Environment } from './protocol.js'

const address = locationSchema.shape.source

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
  return trace(plan, (path) => unwrap(doc.span(path)), path)
}
