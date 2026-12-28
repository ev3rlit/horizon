import type { Mesh } from '../spec'
import { TextureBudget } from '../../../../packages/engine/src/texture-budget'

/** CPU side pool. A completion is only allowed to write its own generation. */
export function residentPages<T>(capacity: number, bytes: number, load: (id: number) => T) {
  const ledger = new TextureBudget(capacity * bytes)
  const slots = new Map<number, { version: number; payload?: T }>()
  const pending: { id: number; version: number; eta: number }[] = []
  let generation = 0,
    stale = 0,
    read = 0
  return {
    tick(clock: number, priority: number[], limit: number, fault?: number) {
      const { admitted, retire } = ledger.plan(
        priority.slice(0, limit).map((id, i) => ({
          key: String(id),
          visible: priority.length - i,
          bytes,
        })),
      )
      for (const key of retire) {
        ledger.release(key)
        slots.delete(+key)
      }
      if (fault !== undefined) slots.delete(fault)
      for (const key of admitted) {
        const id = +key
        if (!slots.has(id) && id !== fault) {
          const version = ++generation
          slots.set(id, { version })
          pending.push({ id, version, eta: clock + 0.04 + (id % 5) * 0.045 })
        }
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        const request = pending[i]
        if (request.eta > clock) continue
        pending.splice(i, 1)
        const row = slots.get(request.id)
        if (!row || row.version !== request.version) stale++
        else {
          row.payload = load(request.id)
          read += bytes
        }
      }
      return {
        stale,
        read,
        pending: pending.length,
        ready: [...slots.values()].filter((v) => v.payload !== undefined).length,
      }
    },
    get: (id: number) => slots.get(id)?.payload,
  }
}

export function partitions(mesh: Mesh) {
  const half = 3 * Math.floor(mesh.indices.length / 6)
  return [mesh.indices.slice(0, half), mesh.indices.slice(half)].map((indices, i) => ({
    ...mesh,
    id: mesh.id + 'Page' + i,
    indices,
  }))
}
