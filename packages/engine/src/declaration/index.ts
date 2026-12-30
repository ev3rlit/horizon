/**
 * Run a project of one or more worlds: define, compile, run, execute operations, apply changes
 * and query state. Start here to host several worlds.
 * @module
 */
export {
  define,
  from,
  compile,
  validate,
  normalize,
  serialize,
  parse,
  hash,
  type Plan,
  type Desired,
  type IR,
  type Project,
  type RuntimePart,
} from './compiler.js'
export {
  declarationSchema,
  changeSchema,
  operationSchema,
  querySchema,
  type Declaration,
  type Operation,
  type Query,
  type Change,
} from './schema.js'
export { run, close, type Host, type Session } from './state.js'
export { apply } from './reconcile.js'
export { analyze, execute } from './operations.js'
export { query, frame as observe, document as describe } from './observe.js'
import { current, type Session } from './state.js'
import { linked, type Plan } from './compiler.js'
import { advanceSchema } from './schema.js'
import type { WorldRuntime, WorldPlan } from '../worlds/index.js'

/** Explicit host adapters for view mounting, workers and generation-pinned
 * clients during migration. Authoring never needs one of these capabilities. */
export const host = <T>(session: Session<T>): WorldRuntime<T> => current(session)
export const core = (plan: Plan): WorldPlan => linked(plan)
export const advance = (seconds: number, source: 'virtual' | 'realtime' = 'virtual') =>
  Object.freeze(advanceSchema.parse({ kind: 'operation', op: 'runtime.advance', seconds, source }))
export { diff, explain, simulate, dispatch } from './tools.js'
export { requestSchema, type Request } from './schema.js'
export { manage } from './manage.js'
export { runAsync } from '../worlds/resident-session.js'
export type { AsyncWorldSession, WorldSessionOptions } from '../worlds/resident.js'
