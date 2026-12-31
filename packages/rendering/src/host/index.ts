/** Runs compiled plans on a device: views, storage, uploads, reports and the standard
 * host module that hands a world to a document.
 * @module
 */
export { createRenderer, createRendererResult } from './renderer'
export { vertexUsage, type VertexSharing } from './vertices'
export { inspectPixels } from './pixel'
export { deformationUsage, type DeformationRetention } from './deformation-retention'
export * from './temporal'
export {
  inspectRender,
  inspectRenderResult,
  inspectTopics,
  type InspectTopic,
  type MemoryGroup,
  type RenderInspection,
} from './inspect'
export { environmentDefaults, sceneHost } from './scene'
export type {
  DisplayIdentity,
  FrameInput,
  HostContext,
  HostModule,
  InputValue,
  Renderer,
  RendererOptions,
  RenderScene,
  RenderView,
  TextureSize,
  CompileProgress,
  ViewOptions,
  ViewReport,
} from './types'
export * from '../scene'
export type { GeometryPage, GeometrySource, GeometryView, VirtualMesh } from '../virtual/types'
export { decodeGeometryPage } from '../virtual/codec'
export { openGeometrySource } from '../virtual/source'
export {
  createVirtualGeometry,
  type VirtualGeometry,
  type GeometryBudget,
  type GeometryPolicy,
  type GeometryStats,
} from '../virtual/world'

export {
  instancePublisher,
  instanceChanges,
  prepareDelta,
  type SceneVersion,
  type SceneUpdate,
} from '../scene/changes'
export * as farSpace from '../far/space'
export * from '../far/session'
export {
  farDrawHost,
  packFarAsset,
  type FarAsset,
  type FarPayload,
  type FarInstance,
  type OwnerTable,
} from '../far/draw'
export { bindFarScene, withFarScene, type FarSceneInputs } from '../far/runtime'

export {
  sampledHost,
  sampleIds,
  type SampledFrame,
  type SampledSource,
} from '../representation/device-host'
export { createResidency, createBufferResidency, type Residency } from '../representation/residency'
