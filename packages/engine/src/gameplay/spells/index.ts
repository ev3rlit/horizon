/**
 * Compose spells as data for gameplay: steps, timing, costs, area hits, chains, stacked effects
 * and edits to existing spells.
 * @module
 */
export * from './builders.js'
export { impact, contactDamage } from './impact.js'
export { chain, chainSchema, readChain, chainHits, type Chain, type ChainTarget } from './chain.js'
export { seconds, milliseconds, microseconds } from '../../chrono/units.js'
export {
  schema,
  stepSchema,
  read,
  readAbility,
  readEffect,
  type Recipe,
  type Ability,
  type Effect,
  type EffectPart,
  type EffectEdit,
  contribution as effectEditSchema,
  type Destination,
  type Impact,
  type Contribution,
  type Step,
  type Signal,
  type Price,
  type Payment,
  type Refund,
} from './model.js'
export {
  library,
  libraryResult,
  catalog,
  install,
  inspect,
  type Library,
  type CatalogEntry,
  type Catalog,
} from './library.js'
export type { Instruction } from './program.js'
export {
  compose,
  composeResult,
  repeatCount,
  byLabel,
  byStep,
  multiply,
  modify,
  replace,
  remove,
  append,
  readEdit,
  editSchema,
  type Edit,
  type Selector,
} from './edit.js'
