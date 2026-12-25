/**
 * Everything in composition plus procedural landscapes: terrain and elevation, noise, plants,
 * materials, camera projection and frames.
 * @module
 */
export * from './world.js'
export * from './composition/index.js'
export * from './runtime.js'
export * from './compile.js'
export * from './time.js'
export * from './pigments.js'
export * from './shot.js'
export * from './policy.js'
export * from './projection.js'
export * from './texture-budget.js'
export * from './material-policy.js'
export * from './terrain.js'
export * from './elevation.js'
export { lineFromTrack } from './detail.js'
export * from './architecture.js'
export * from './rocks.js'
export * from './limits.js'
export * from './survey.js'
export * from './meadow.js'
export { flowArea } from './drainage.js'
export {
  analysisRegion,
  sampleTerrainGrid,
  analyzeTerrain,
  type AnalysisGrid,
  type TerrainAnalysis,
} from './analysis.js'
export type { Ground, TerrainMesh, TerrainSurface } from './adaptive.js'
export { withSurround, surroundRadius } from './surround.js'
