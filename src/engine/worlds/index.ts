import type { CompileOptions } from '../composition/algebra.js'
import { attempt } from '../result.js'
import { linkWorlds, type LinkedProject } from './definition.js'
import type { WorldHost } from './views.js'
export type { WorldRoute, Connection } from './routes.js'
export { routeSchema } from './routes.js'
export type { Placement } from './placements.js'
export type { WorldHost, WorldView, ViewSpec, ViewSurface, MountView } from './views.js'
export { viewSchema } from './views.js'
import { WorldRuntime } from './runtime.js'

export type { FrameBudget } from './scheduler.js'
export {
  deriveWorld,
  executionSchema,
  projectSchema,
  definitionSchema,
  clockSchema,
} from './definition.js'
export type { WorldDefinition, WorldProject, ClockPolicy } from './definition.js'
export type {
  WorldHandle,
  WorldEntity,
  WorldOutput,
  WorldStatus,
  WorldInspection,
  WorldRuntime,
} from './runtime.js'

export type WorldPlan = LinkedProject & {
  readonly create: <T = unknown>(host?: WorldHost<T>) => WorldRuntime<T>
}
export function compileWorlds(source: unknown, options?: CompileOptions): WorldPlan {
  const project = linkWorlds(source, options)
  return Object.freeze({
    ...project,
    create: <T = unknown>(host: WorldHost<T> = {}) => new WorldRuntime(project, host),
  })
}
export const compileWorldsResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileWorlds(source, options), 'compile', 'world.invalid')

export type { WorldTrace } from './profile.js'

export { worldSnapshotSchema, readWorldSnapshot, type WorldSnapshot } from './snapshot.js'
export { diffWorlds, type WorldChange } from './diff.js'
export {
  worldReplaySchema,
  readWorldReplay,
  type WorldRecording,
  type WorldReplay,
  type ReplayResult,
  type WorldRequest,
} from './replay.js'
export type { WorldPool } from './pool.js'
export {
  evaluateWorlds,
  evaluationSchema,
  type WorldEvaluation,
  type WorldRun,
  type EvaluationReport,
} from './evaluate.js'
export {
  manageWorlds,
  worldCommandSchema,
  worldAddressSchema,
  readWorldCommand,
  type WorldManager,
  type WorldCommand,
  type WorldAction,
  type WorldClient,
  type WorldFrame,
} from './manager.js'
