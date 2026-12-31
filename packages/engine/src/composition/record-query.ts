import { standardAlgebra } from './algebra.js'
import { linkQuery as link, type Pipeline } from './record-expression.js'
import type { Ports, RecordOptions } from './record-plan.js'

export { pipelineSchema, type Pipeline } from './record-expression.js'

/** Standalone queries use the complete registry unless the host supplies its own. */
export function linkQuery(ir: Pipeline, ports: Ports = {}, options: Partial<RecordOptions> = {}) {
  return link(ir, ports, { ...options, algebra: options.algebra ?? standardAlgebra })
}
