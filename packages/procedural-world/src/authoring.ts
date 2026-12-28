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
export {
  compileProceduralWorld,
  worldBudget,
  type ProceduralPlan,
  type BuildRequest,
  type BuildPorts,
  type WorldCut,
  type Candidate,
} from './authoring/plan.js'
export {
  openRecipe,
  openWorldDocument,
  type WorldDocument,
  type FrameKey,
  type Edit,
  type AuthorPorts,
  type Change,
  type Boundary,
  type Hit,
} from './authoring/document.js'
