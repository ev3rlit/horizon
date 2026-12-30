import type { CpuPool } from '../cpu/index.js'
import { rootOf, type CpuLease } from '../cpu/internal.js'
import { fault } from '../cpu/wire.js'
import { worldPool, type WorldPool, type WorkerReply } from './pool.js'
const views = new WeakMap<WorldPool, { pool: CpuPool; claim(bytes: number): CpuLease }>()
export function worldCapacity(view: WorldPool) {
  const pool = views.get(view)?.pool
  return pool && { size: pool.size, ...pool.inspect() }
}
export function claimWorld(view: WorldPool, bytes = 0): CpuLease {
  const entry = views.get(view)
  if (!entry) throw fault('world', 'unsupported')
  return entry.claim(bytes)
}
/** Borrow a fixed number of lanes from an existing CPU budget for one world session at a time. */
export function asWorldPool(pool: CpuPool, slots = pool.size): WorldPool {
  return worldView(pool, slots, false)
}
export function worldView(pool: CpuPool, slots: number, owned: boolean): WorldPool {
  const root = rootOf(pool)
  if (!Number.isSafeInteger(slots) || slots < 1 || slots > pool.size) throw fault('world', 'workerSize')
  const cache = {}
  let current: CpuLease | undefined, prediction: CpuLease | undefined, closing: Promise<void> | undefined
  const lastSlots: number[] = []
  function claim(bytes: number, legacy = false) {
    if (closing) throw fault('world', 'workerClosed')
    if (current?.active) throw fault('world', 'workerBusy')
    current = root.claim(slots, bytes, 'world', legacy ? cache : undefined)
    return current
  }
  const adapter = worldPool(
    slots,
    (index, receive, fail) => {
      const abort = new AbortController()
      let sent: Promise<void> | undefined
      return {
        send(data) {
          const lease = prediction!
          lastSlots[index] = lease.slots[index]
          sent = lease
            .call(index, 'prediction', data, { signal: abort.signal })
            .then((reply) => receive(reply as WorkerReply), fail)
        },
        async terminate() {
          abort.abort()
          await sent
          if (prediction?.active) await prediction.replace(index)
        },
      }
    },
    (slot) =>
      !!prediction && lastSlots[slot] === prediction.slots[slot] && root.warm(prediction, slot, cache),
  )
  function shutdown() {
    if (!closing) {
      detach()
      const work = [adapter.close(), current?.release()]
      closing = Promise.all(work).then(() => root.forget(cache))
    }
    return closing
  }
  const detach = root.listen(shutdown)
  const view = Object.freeze({
    ...adapter,
    reserve() {
      const release = adapter.reserve()
      try {
        const lease = (prediction = claim(0, true))
        return () => {
          if (prediction !== lease) return
          prediction = undefined
          release()
          void lease.release().catch(() => {})
        }
      } catch (error) {
        release()
        throw error
      }
    },
    async close() {
      await shutdown()
      if (owned) await pool.close()
    },
  })
  views.set(view, { pool, claim })
  return view
}
