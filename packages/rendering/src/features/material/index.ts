/** Declares materials from layers, masks and fields, and the feature that holds them.
 * @module
 */
import { defineFeature } from '../../ir/feature'
import { contractModules, contractSlots, normalModule, standardModule } from './contract'
import { latticeSlot } from './shaders/noise'
export { materialLattice, latticePages } from './lattice'
import { libraryModules } from './library'

export { materialSets, shadingModel, type MaterialSet } from './contract'
export { defineMaterial, standardMaterial, type MaterialOptions } from './define'
export {
  field,
  mask,
  type Basis,
  type Cells,
  type NoiseOptions,
  type Stripes,
  type Tiles,
} from './field'
export { color, layer, mapping, shading, slope, surface, texture } from './surface'
export type { Layer, Shading, SurfaceProperties } from './surface'
export { point } from './point'
export { defineMaterialOperation, recordSurface } from './operation'
export { partitionSurface } from './node'
export type * from './node'

/** Declares what a material is: the slots that materials fill, the types they share, the
 * operators they are made of and the standard surface that is used where nobody fills them.
 * It has no passes. */
export const surfaces = defineFeature({
  id: 'surfaces',
  category: 'material',
  description: 'The contract between materials and the passes that draw them.',
  parameters: {},
  build: () => [
    ...contractModules,
    normalModule,
    standardModule,
    ...libraryModules,
    latticeSlot,
    ...contractSlots,
  ],
})

export * from './source'
export * from './runtime'
export * from './exchange'
export * from './research'
export * from './bake'
export {
  materialBake,
  materialPreviewBake,
  materialPassGroups,
  materialSeedHost,
  type MaterialBakeRequest,
} from './device-bake'
export * from './variants'
export * from './calibration'
export * from './planning'
export * from './primitives'
export * from './patterns'
export * from './graph'
export { createGraphEvaluator } from './graph-evaluation'
export * from './bundle'
export * from './spatial'
export * from './spatial-image'
export * from './spatial-pattern'
export * from './spatial-perception'
export { materialPairBake } from './device-pair'
