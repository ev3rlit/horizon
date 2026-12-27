/**
 * Build 3D models from boxes, cylinders, cones and other shapes.
 * @module
 */
export { compose, defineFeature } from '../composition/dsl.js'
export * from './schema.js'
export {
  compileModel,
  compileModelResult,
  instancesFrom,
  type Affine,
  type Instance,
  type ModelPlan,
  type Placement,
} from './compile.js'
export * from './mesh.js'
export { jitteredGrid, type Area, type Site } from './placement.js'
export type { SolidPart, Solid, SolidFace, ElementKey, CornerUV } from './solid.js'
export {
  compileModelSource,
  modelOptionPath,
  modelDefinitions,
  modelSourceSchema,
  workshop,
  workshopV2,
  workshopV3,
  workshopV4,
  type ModelSource,
  type ModelDefinitions,
  type ModelingPlan,
  type ModelStep,
} from './source.js'
export {
  boxSolid,
  faceArea,
  faceNormal,
  inspectTopology,
  solidVolume,
  type Topology,
} from './topology.js'
export { validateSolid } from './quality.js'
export * from './selection.js'
export * from './evaluate.js'
export * from './artifact.js'
export * from './edits.js'
export * from './boolean.js'
export * from './assembly.js'
export * from './session.js'
export { inspectModel } from './inspect.js'
export * from './transfer.js'
export * from './comparison.js'
export * from './distribution.js'
export * from './volume.js'
export * from './deform.js'
export * from './request.js'
export * from './publication.js'
export * from './repick.js'
export {
  surfaceNetworkSchema,
  surfaceOffsetSchema,
  type SurfaceNetwork,
  type SurfaceOffset,
  type SurfacePatch,
  type SurfaceSeam,
  type SurfaceSide,
} from './surface-layout.js'
export { surfaceNetworkSolid, offsetSurface } from './surface-network.js'
