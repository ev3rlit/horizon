/**
 * Connect committed world outputs to frame groups and a rendering source.
 * @module
 */
export * from './binding'
export * from './group'
export * from './presentation'
export * from './evidence'

export * from './animated-gltf'
export {
  deformWorld,
  type Deformations,
  type DeformationSample,
  type DeformationRow,
  type VertexDeformation,
} from '../scene/deformation'
export {
  compileIndexedDeformation,
  type IndexedDeformation,
  type IndexedFrame,
} from '../scene/indexed-deformation'
export { characterGeometry } from '../features/geometry/character'
export * from './character-view'

export * from './cinematic'
