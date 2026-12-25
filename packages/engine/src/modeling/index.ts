/**
 * Build 3D models from boxes, cylinders, cones and other shapes.
 * @module
 */
export { compose, defineFeature } from '../composition/dsl.js'
export * from './schema.js'
export {
  compileModel,
  compileModelResult,
  type Affine,
  type Instance,
  type ModelPlan,
} from './compile.js'
export * from './mesh.js'
