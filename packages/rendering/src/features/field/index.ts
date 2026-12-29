/** Values over space: operators that make fields from fields, the declaration that answers a slot
 * with one, and their evaluation on the CPU. */
export {
  bakeField,
  declareField,
  fieldLibrary,
  fieldSlot,
  placedTexture,
  rasterFeature,
  type FieldContract,
  type RasterPrecision,
} from './declare'
export { evaluateField, rasterizeField, type FieldSources } from './evaluate'
export { fields, type OctaveOptions, type PatternOptions } from './fields'
export { fieldHost, hostField, hostRaster, type FieldSampler, type RasterSource } from './host'
export {
  fieldNode,
  registerOperator as defineFieldOperator,
  type FieldLike,
  type FieldPlace,
  type FieldSpace,
  type FieldValue,
  type FieldWidth,
  type Operator as FieldOperator,
  type SpatialField,
} from './node'
export { latticeRandom } from './noise'
export {
  changedRegion,
  propagate,
  planReuse,
  type Footprint,
  createRaster,
  editRaster,
  gridOf,
  mapRasters,
  packRasters,
  rasterGradient,
  resampleRaster,
  sampleRaster,
  type Grid,
  type Raster,
  type RasterFilter,
  type Region,
} from './raster'

export { sourceField, sourceFieldWith, type FieldSourceOperator } from './source'
