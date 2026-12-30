/**
 * Lower-level multi-world tools behind runtime: compile world projects, evaluate worlds in
 * batches, compare them and manage them by command.
 * @module
 */
import type { CompileOptions } from '../composition/algebra.js'
import { attempt } from '../result.js'
import { linkWorlds } from './definition.js'
import { createPlan, type WorldPlan } from './plan.js'
export type { WorldRoute, Connection } from './routes.js'
export { routeSchema } from './routes.js'
export type { Placement } from './placements.js'
export type { WorldHost, WorldView, ViewSpec, ViewSurface, MountView } from './views.js'
export { viewSchema } from './views.js'
export type { WorldPlan } from './plan.js'

export type { FrameBudget } from './scheduler.js'
export * from './execution.js'
export * from './execution-scheduler.js'
export { bindWorldOperation } from './operation.js'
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

export function compileWorlds(source: unknown, options?: CompileOptions): WorldPlan {
  return createPlan(linkWorlds(source, options))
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
export { asWorldPool } from './view.js'
export { residentWorker } from './resident-worker.js'
export {
  registerWorldDriver,
  worldDriverSchema,
  worldDriveSchema,
  worldLimitsSchema,
  worldBuild,
  type WorldData,
  type WorldDriver,
  type WorldDrive,
  type WorldSelection,
  type WorldSessionOptions,
  type WorldCheckpoint,
  type AsyncWorldRuntime,
  type AsyncWorldSession,
} from './resident.js'
