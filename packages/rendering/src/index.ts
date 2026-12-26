/** Declares what to render as data, composes it, and compiles it into a plan for a device. Start
 * with `render.define(...)`; views and devices come from the `host`, `webgpu` and `webgl2` entries.
 * @module
 */
export { render } from './render'
export * from './ir/build'
export * from './ir/compose'
export {
  hashDocument,
  parseDocument,
  parseDocumentResult,
  parseFeature,
  parseFeatureResult,
  parseMaterial,
  renderingJsonSchema,
  serializeDocument,
} from './ir/document'
export {
  defineFeature,
  describeFeature,
  parameter,
  withParameters,
  type FeatureContract,
  type FeatureDefinition,
  type Options,
  type Parameters,
  type Resolved,
} from './ir/feature'
export * from './compile'
export type * from './ir/types'
export * from './ir/source'
export {
  bindingSchema,
  checkBindings,
  checkRenderConnection,
  checkRenderValue,
  renderPortSchema,
  validateSourceContracts,
  type RenderPort,
  type RenderPorts,
} from './ir/semantics'
