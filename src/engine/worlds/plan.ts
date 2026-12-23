import type { LinkedProject } from './definition.js'
import type { WorldHost } from './views.js'
import { WorldRuntime } from './runtime.js'

export type WorldPlan = LinkedProject & {
  readonly create: <T = unknown>(host?: WorldHost<T>) => WorldRuntime<T>
}

export function createPlan(project: LinkedProject): WorldPlan {
  return Object.freeze({
    ...project,
    create: <T = unknown>(host: WorldHost<T> = {}) => new WorldRuntime(project, host),
  })
}
