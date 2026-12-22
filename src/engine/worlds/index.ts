import type { CompileOptions } from '../composition/algebra.js'
import { attempt } from '../result.js'
import { linkWorlds } from './definition.js'
import { WorldRuntime } from './runtime.js'

export { projectSchema, definitionSchema, clockSchema } from './definition.js'
export type { WorldDefinition, WorldProject, ClockPolicy } from './definition.js'
export type {
  WorldHandle,
  WorldEntity,
  WorldOutput,
  WorldStatus,
  WorldSnapshot,
  WorldRuntime,
} from './runtime.js'

export function compileWorlds(source: unknown, options?: CompileOptions) {
  const project = linkWorlds(source, options)
  return Object.freeze({ ...project, create: () => new WorldRuntime(project) })
}
export const compileWorldsResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileWorlds(source, options), 'compile', 'world.invalid')
export type WorldPlan = ReturnType<typeof compileWorlds>
