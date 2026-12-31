/** Plan, link and audit deployments from the original declarations and their bound operations. @module */
export { operation, game, combine } from './collect.js'
export { target, catalog, plan, defaults, authorize } from './plan.js'
export { emit, verify } from './emit.js'
export type {
  Ref,
  Binding,
  Sources,
  OperationSource,
  GameSource,
  Location,
  Route,
  Observation,
  Target,
  Provider,
  Catalog,
  Site,
  Edge,
  Unit,
  Part,
  Choice,
  Reason,
  Artifact,
  Evidence,
  Report,
  Plan,
  Entry,
} from './data.js'
export { identity } from './data.js'
