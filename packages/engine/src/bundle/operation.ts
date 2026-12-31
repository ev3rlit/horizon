/** Link a saved operation to selected default providers and open independent sessions. @module */
import { algebra, type Primitive } from '../composition/algebra-core.js'
import type { Ports } from '../composition/record-plan.js'
import type { Operand, OutputOf } from '../composition/record-language.js'
import type { Result } from '../result.js'
import { attempt } from '../result.js'
import type { Declaration } from '../operation/normal.js'
import { compileWith, type CompileOptions, type Inputs, type Plan } from '../operation/plan.js'

export { execute, type CompileOptions, type Inputs, type Plan } from '../operation/plan.js'
export type Defaults = { primitives: readonly Primitive[]; ports: Ports }

/** Use these built-ins while preserving the declaration's separate host ports and custom algebra. */
export function linkOperation<T, const I extends Inputs = {}>(
  source: Declaration<T>,
  options: CompileOptions<I>,
  defaults: Defaults,
): Result<Plan<T, I>>
export function linkOperation<const O extends Operand, const I extends Inputs = {}>(
  source: O,
  options: CompileOptions<I>,
  defaults: Defaults,
): Result<Plan<OutputOf<O>, I>>
export function linkOperation(
  source: Declaration | Operand,
  options: CompileOptions,
  defaults: Defaults,
) {
  const registry = attempt(() => algebra(...defaults.primitives), 'compile', 'operation.invalid')
  return registry.ok
    ? compileWith(source, options, { algebra: registry.value, ports: defaults.ports })
    : registry
}

export { deployment } from './runtime.js'
