import { openWorlds } from './resident-session.js'
import type { AsyncWorldRuntime, WorldSessionOptions } from './resident.js'
import type { LinkedProject } from './definition.js'
import type { WorldHost } from './views.js'
import { WorldRuntime } from './runtime.js'

export type WorldPlan = LinkedProject & {
  /** Open an ordered asynchronous session on this plan. */
  readonly createAsync: (options?: WorldSessionOptions) => Promise<AsyncWorldRuntime>
  readonly create: <T = unknown>(host?: WorldHost<T>) => WorldRuntime<T>
}

export function createPlan(project: LinkedProject): WorldPlan {
  const plan: WorldPlan = Object.freeze({
    ...project,
    createAsync: (options?: WorldSessionOptions) => openWorlds(plan, options),
    create: <T = unknown>(host: WorldHost<T> = {}) => new WorldRuntime(project, host),
  })
  return plan
}
