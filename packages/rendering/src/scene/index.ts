/** @module Worlds and what they are made of: view maths, procedural meshes, a glTF loader and
 * the feature that keeps a world on the GPU. */
export {
  cameraPlanes,
  cameraValues,
  exposureOf,
  exposureValue,
  frustumPlanes,
  halton,
  jitterOffset,
  jitterPhases,
  orthographicMatrix,
  pixelHeight,
  projectionMatrix,
  projectPoint,
  sphereInFrustum,
  type CameraFrame,
  type ViewValues,
} from './camera'
export { cullInstances, fadeOf, levelCode, selectLevels, type CulledList, type LodState } from './cull'
export {
  loadGltf,
  loadGltfResult,
  type DecodedImage,
  type GltfMaterial,
  type GltfOptions,
  type GltfParts,
} from './gltf'
export { textureMips } from './images'
export { instanceFlag, lightKind, sceneBuffers, sceneData, surfaceFlag } from './layout'
export { axisRotation, lookAt, multiplyQuaternions, normalizeQuaternion, rotate } from './math'
export {
  boxMesh,
  cylinderMesh,
  deriveTangents,
  displacedSphereMesh,
  planeMesh,
  sphereMesh,
  type SphereCuts,
} from './meshes'
export {
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  roundOutline,
  sheetMesh,
  tubeMesh,
  type MeshPart,
  type Point2,
} from './shapes'
export { validateCamera, validateWorld, validateWorldResult } from './validate'
export { modelWorld, loadModelGltf, type ModelWorldOptions, type ImportedModel } from './model'
export type * from './types'

export type { GlbFinish } from './static-pbr'
export { exportModelGlb, type ModelGlb, type ModelGlbOptions, type GlbLossKind } from './glb'
