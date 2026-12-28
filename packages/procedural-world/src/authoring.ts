/**
 * Read, compile and edit procedural worlds, keeping references to authored assets.
 * @module
 */
export {
  readWorldRecipe,
  packWorldRecipe,
  type WorldSource,
  type WorldInput,
  type Delivery,
} from './authoring/source.js'
export { limits, versions, type Recipe, type Node, type Limits } from './authoring/schema.js'
