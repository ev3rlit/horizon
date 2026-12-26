import { checkTree, freeze } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { documentSchema, registrySchema } from './schema.js'
import { link } from './link.js'
import { openSession } from './session.js'
import type { ExecutionDocument, ExecutionPlan, Registry } from './types.js'

/** Validate and link scoped work into a reusable clock plan without opening any host resources. */
export function compileExecution(
  document: ExecutionDocument,
  registry: Registry,
): Result<ExecutionPlan> {
  return attempt(
    () => {
      checkTree(document)
      checkTree(registry)
      const graph = link(freeze(documentSchema.parse(document)), freeze(registrySchema.parse(registry)))
      const plan: ExecutionPlan = {
        document: graph.document,
        open: (bindings, snapshot) => openSession(graph, bindings, snapshot),
      }
      return Object.freeze(plan)
    },
    'compile',
    'execution.compile',
  )
}
