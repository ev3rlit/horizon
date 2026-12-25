/**
 * Capture, restore, read, compare and forget the saved state of a running world.
 * @module
 */
import type { WorldSnapshot } from '../worlds/snapshot.js'
import { data } from './data.js'
import type { Instance, SnapshotRef, WorldRef } from './schema.js'
export { diffWorlds as diff } from '../worlds/diff.js'

export const ref = (id: string) => data({ kind: 'ref', target: 'snapshot', id })
export const capture = (target: WorldRef, slot?: string) =>
  data({ kind: 'operation', op: 'snapshot.capture', target, ...(slot !== undefined && { slot }) })
export const restore = (source: SnapshotRef | WorldSnapshot, instance: Instance) =>
  data({ kind: 'operation', op: 'snapshot.restore', source, instance })
export const forget = (source: SnapshotRef) => data({ kind: 'operation', op: 'snapshot.forget', source })
export const read = (source: SnapshotRef) => data({ kind: 'query', op: 'snapshot.read', source })
