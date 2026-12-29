/**
 * Build 3D models from boxes, cylinders, cones and other shapes.
 * @module
 */
import type { Result } from '../result.js'
import type { ModelAssets } from './deform.js'
import { evaluateModel as evaluatePlan, type EvaluatedModel as PlanModel } from './evaluate.js'
import type { ModelingPlan } from './source.js'
import {
  evaluateModel as evaluateSurface,
  type EvaluatedModel as SurfaceModel,
  type SurfaceSource,
} from './surface.js'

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
export { modeling, type SurfaceSource, type Ribbon, type Sculpt } from './surface.js'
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
export {
  editModelSource,
  evaluateModelCandidate,
  openModelSource,
  type ModelCallTrace,
  type ModelCandidate,
  type ModelEdit,
} from './evaluate.js'
export * from './artifact.js'
export * from './edits.js'
export * from './boolean.js'
export * from './assembly.js'
export * from './parts.js'
export { bridgeLoops, surfaceSampler } from './mesh-surface.js'
export { linearRGB } from './rgb.js'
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

/** A compiled plan yields parts and selections. A ribbon source yields geometry and spans. */
export type EvaluatedModel<T extends ModelingPlan | SurfaceSource = ModelingPlan> =
  T extends SurfaceSource ? SurfaceModel : PlanModel

/** Evaluate a ribbon source directly, or a compiled workshop plan with its approved assets. */
export function evaluateModel(source: SurfaceSource): EvaluatedModel<SurfaceSource>
export function evaluateModel(
  plan: ModelingPlan,
  assets?: ModelAssets,
  options?: { preview?: boolean },
): Result<EvaluatedModel>
export function evaluateModel(
  input: SurfaceSource | ModelingPlan,
  assets?: ModelAssets,
  options?: { preview?: boolean },
) {
  return 'ribbons' in input ? evaluateSurface(input) : evaluatePlan(input, assets, options)
}

export { compileModelProject, type ProjectPlan, type ProjectEvaluation } from './project-plan.js'
export {
  modelAssemblySchema,
  modelAssemblySource,
  extendModelAssembly,
  replaceModelFunction,
  type ModelAssembly,
  type ModelGroupPart,
  type ModelInsertion,
} from './assembly-source.js'
export {
  modelParts,
  bindModelParts,
  type ModelPartsPreview,
  type ModelPartsHost,
} from './assembly-binding.js'
export {
  openModelProject,
  type ProjectDocument,
  type ProjectOpen,
  type ProjectIntent,
  type ProjectChange,
  type ProjectJob,
  type ProjectChangeSet,
  type ProjectState,
  type ProjectFrame,
  type ProjectPresentation,
  type ProjectArgument,
  type ProjectLocation,
  type ProjectSelection,
  type ProjectReselection,
} from './project-document.js'
export type { ProjectSource, ProjectControl, ProjectLimits } from './project-source.js'
export { projectElement } from './project-output.js'
