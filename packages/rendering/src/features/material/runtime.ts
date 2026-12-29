/** Bounded field evaluation, page lifetime, surface state and optical responses.
 * @module
 */
export * from './runtime-raster'
export * from './runtime-pages'
export * from './adaptive'
export * from './runtime-state'
export * from './runtime-optics'
export * from './runtime-bake'
export * from './runtime-host'
export {
  materialChannelSampler,
  importMaterialChannel,
  packMaterialChannels,
  adjustMaterialHSV,
} from './image-channel'
export * from './painting'
export * from './image-filter'
export * from './image-mask'
export * from './geometry'
export * from './environment'
export * from './environment-attributes'
export * from './image-details'

export * from './coatings'

export {
  compileMaterialVisibility,
  type MaterialOccluder,
  type MaterialCoverageInputs,
} from './optical-mesh'
export { materialOpticalMedium, type MaterialIndexSpectrum } from './optical-spectrum'
export * from './optical-transfer'
export * from './optical-image'
