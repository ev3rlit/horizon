import { linkPolicy } from '../cpu/plan.js'
import { normalizePolicy, type Policy } from '../cpu/policy.js'
import { checkTree, freeze } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import { documentSchema, registrySchema } from './schema.js'
import { link, type Graph } from './link.js'
import { openSession } from './session.js'
import type { ExecutionDocument, ExecutionPlan, Registry } from './types.js'

const graphs = new WeakMap<ExecutionPlan, Graph>()
export function graphOf(plan: unknown) {
  return graphs.get(plan as ExecutionPlan)
}

/** Validate and link scoped work into a reusable clock plan without opening any host resources. */
export function compileExecution(
  document: ExecutionDocument,
  registry: Registry,
  policy?: Policy,
): Result<ExecutionPlan> {
  return attempt(
    () => {
      checkTree(document)
      checkTree(registry)
      const graph = link(freeze(documentSchema.parse(document)), freeze(registrySchema.parse(registry)))
      const planPolicy =
        policy === undefined ? undefined : normalizePolicy(policy, ['plans', 0, 'policy'])
      function fork(): ExecutionPlan {
        const plan: ExecutionPlan = {
          document: graph.document,
          open: (bindings, snapshot) => openSession(graph, bindings, snapshot),
        }
        graphs.set(plan, graph)
        return Object.freeze(plan)
      }
      return linkPolicy(fork(), fork, undefined, planPolicy)
    },
    'compile',
    'execution.compile',
  )
}
