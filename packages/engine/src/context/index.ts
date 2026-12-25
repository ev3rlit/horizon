/**
 * Settings inherited through nested scopes, such as language, theme or scale, that games and UI
 * read.
 * @module
 */
import { attempt } from '../result.js'
import { linkContexts, simulationPlan, type ContextOperation } from './compile.js'
import { createRuntime, type ContextOptions } from './runtime.js'
export {
  read,
  literal,
  call,
  select,
  set,
  inherit,
  contextSchema,
  contextProfileSchema,
  scopeSchema,
  changesSchema,
} from './schema.js'
export type {
  ContextProgram,
  ContextProfile,
  ContextInput,
  DerivedContext,
  ContextChange,
  ContextUnit,
  ContextValue,
  Expression,
  ScopeDefinition,
  ValueType,
} from './schema.js'
export type { ContextOperation } from './compile.js'
export { transitions } from './transitions.js'
export { variant, type VariantSpec } from './variants.js'
export type { ResourceBinding, ResourceLease, TransitionHost } from './resources.js'
export type {
  ContextRuntime,
  ContextScope,
  ContextOptions,
  ContextPreview,
  ContextCommit,
  ScopeDelta,
  WriteOptions,
} from './runtime.js'

export function compileContexts(source: unknown, operations?: readonly ContextOperation[]) {
  const plan = linkContexts(source, operations)
  return Object.freeze({
    ir: plan.ir,
    create: (options?: ContextOptions) => createRuntime(plan, options),
    simulation(keys?: readonly string[]) {
      const subset = simulationPlan(plan, keys)
      return Object.freeze({
        ir: subset.ir,
        create: (options?: ContextOptions) => createRuntime(subset, options),
      })
    },
  })
}
export const compileContextsResult = (...args: Parameters<typeof compileContexts>) =>
  attempt(() => compileContexts(...args), 'compile', 'context.invalid')
export type ContextPlan = ReturnType<typeof compileContexts>
