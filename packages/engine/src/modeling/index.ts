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

export {
  modeling,
  evaluateModel,
  type EvaluatedModel,
  type SurfaceSource,
  type Ribbon,
  type Sculpt,
} from './surface.js'
