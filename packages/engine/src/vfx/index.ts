/**
 * Particle and decal effects such as sparks, dust and impacts, with timing and sequences.
 * @module
 */
export * from './schema.js'
export * from './impact.js'
export type {
  Particle,
  VisibleLayer,
  LayerSample,
  VfxProfile,
  VfxFrame,
  VfxBuffer,
  VfxInstance,
} from './frame.js'
export type { LayerLayout } from './plan.js'
export * from './compile.js'
export * from './sequence.js'
export { onContact } from './contact.js'
