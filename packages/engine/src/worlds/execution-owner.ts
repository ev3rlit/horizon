import type { ClockObservation } from '../execution/observation.js'
import type { ExecutionWorld, SavedExecutionWorld } from './execution.js'

// Private capability of native worlds. Structural third-party owners retain
// their original drive API but cannot attest to an unused or restored lane.
export type SchedulerOwner = {
  saved?: SavedExecutionWorld
  started: boolean
  claimed: boolean
  busy: boolean
  readonly closed: boolean
  readClock?: (name: string) => ClockObservation
  advance: ExecutionWorld<unknown>['advance']
  snapshot: ExecutionWorld<unknown>['snapshot']
}
export const owners = new WeakMap<object, SchedulerOwner>()
