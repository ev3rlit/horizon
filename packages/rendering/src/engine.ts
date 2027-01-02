/** The only file that knows where the engine lives. */
export {
  EngineFault,
  attempt,
  err,
  issue,
  ok,
  type EngineIssue,
  type Result,
} from '../../engine/src/result'
export { library } from '../../engine/src/composition/library'
export { declarationReader } from '../../engine/src/authoring'
export { defineFeature as defineCall } from '../../engine/src/composition/dsl'
export { checkConnection } from '../../engine/src/composition/ports'
export { portSchema } from '../../engine/src/composition/schema'
export { checkTree } from '../../engine/src/declarations'
export { compileField, type FieldPlan, type FieldTile } from '../../engine/src/field/index'
export { jitteredGrid, type Area } from '../../engine/src/modeling/placement'
export * as operation from '../../engine/src/operation/index'
export type { ModelArtifact, ArtifactMesh, ArtifactInstance } from '../../engine/src/modeling/artifact'
export type { Affine } from '../../engine/src/modeling/compile'
export type { WorldCommit } from '../../engine/src/worlds/execution'
export type { Scope, Stamp, ExecutionRequest, ExecutionSession } from '../../engine/src/execution/types'
export { compileExecution, type Report, type Ticket } from '../../engine/src/execution/index'
export * from '../../engine/src/geometry/tessellation/types'
export * from '../../engine/src/geometry/tessellation/math'
export * from '../../engine/src/geometry/tessellation/meshes'
export * from '../../engine/src/geometry/tessellation/shapes'
export { fault as meshFault } from '../../engine/src/geometry/tessellation/fault'
export {
  pickModelFace,
  repickModelFace,
  modelSurfaceAddress,
  resolveModelSurface,
  type ModelHit,
} from '../../engine/src/modeling/index'

export * as observation from '../../engine/src/observation/index'
export { resolveRevision } from '../../engine/src/observation/revisions'
export * as observationMath from '../../engine/src/observation/math/index'
export { binaryCounts } from '../../engine/src/observation/analysis/binary'
export { field, directionalLight, type VolumeField } from '../../engine/src/field/index'
export { digest } from '../../engine/src/cinematic/data'
export { grid as spatialGrid } from '../../engine/src/observation/analysis/source'
export * as spatialProfile from '../../engine/src/observation/analysis/profile'
export { compile as compileSpatialProfile } from '../../engine/src/observation/analysis/profile'

export * as virtualField from '../../engine/src/field/index'
export type { TiledField } from '../../engine/src/field/index'
