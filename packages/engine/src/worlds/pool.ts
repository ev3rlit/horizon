import { sameData } from '../declarations.js'
import { EngineFault, issue, type Result } from '../result.js'
import type { WorldPlan } from './index.js'
import type { WorldReplay, ReplayResult } from './replay.js'
import type { WorldSnapshot } from './snapshot.js'
import { cancelled, type WorldRun } from './evaluate.js'
import { unpack, type WorkerResult } from './transfer.js'

export type JobMessage = { ir?: WorldPlan['ir']; saved?: WorldSnapshot; replay: WorldReplay }
export type WorkerReply = Result<{ result: WorkerResult; computeMs: number; thread: number }>
type Reply = Omit<WorldRun, 'id'> & { result: ReplayResult }
type Port = { send(data: JobMessage): void; idle?(): void; terminate(): Promise<void> }
type Start = (
  index: number,
  receive: (reply: WorkerReply) => void,
  fail: (error: unknown) => void,
) => Port
type Lane = {
  port: Port
  current?: { accept(reply: WorkerReply): void; reject(reason: unknown): void }
  ir?: WorldPlan['ir']
  saved?: WorldSnapshot
  thread: number
  completed: number
}
function fault(reason: string) {
  return new EngineFault(issue('world.worker' + reason, { phase: 'effect' }))
}

/** One runtime can borrow several workers. A lane keeps at most one plan
 * and one initial snapshot, and receives fresh mutable state on every run. */
export function worldPool(size: number, start: Start, warm?: (index: number) => boolean) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 16) throw fault('Size')
  const lanes = new Map<number, Lane>()
  const closing = new Set<Promise<void>>()
  let closed = false,
    reserved: object | undefined
  function retire(index: number, lane: Lane, error: unknown) {
    if (lanes.get(index) !== lane) return
    lanes.delete(index)
    const stopped = lane.port.terminate()
    closing.add(stopped)
    stopped.then(
      () => closing.delete(stopped),
      () => closing.delete(stopped),
    )
    const pending = lane.current
    if (pending) void stopped.then(() => pending.reject(error), pending.reject)
    lane.current = undefined
  }
  function open(index: number): Lane {
    const port = start(
      index,
      (reply) => lane.current?.accept(reply),
      (error) => retire(index, lane, error),
    )
    const lane: Lane = { port, thread: 0, completed: 0 }
    lanes.set(index, lane)
    return lane
  }
  return Object.freeze({
    size,
    reserve() {
      if (closed) throw fault('Closed')
      if (reserved || closing.size || [...lanes.values()].some((lane) => lane.current))
        throw fault('Busy')
      const reservation = {}
      reserved = reservation
      return () => {
        if (reserved === reservation) reserved = undefined
      }
    },
    async run(
      slot: number,
      ir: WorldPlan['ir'],
      saved: WorldSnapshot,
      replay: WorldReplay,
      signal?: AbortSignal,
    ): Promise<Reply> {
      if (closed) throw fault('Closed')
      if (!reserved || !Number.isInteger(slot) || slot < 0 || slot >= size) throw fault('Slot')
      if (signal?.aborted) throw cancelled()
      const started = performance.now()
      const lane = lanes.get(slot) ?? open(slot)
      if (lane.current) throw fault('Busy')
      const reused = lane.ir === ir && (!warm || warm(slot))
      // Validation detaches a fresh, frozen copy for every evaluation. Compare
      // content across batches and keep the identity fast path within one batch.
      const reusedSnapshot = reused && sameData(lane.saved, saved)
      return new Promise<Reply>((resolve, reject) => {
        function abort() {
          retire(slot, lane, cancelled())
        }
        function done() {
          signal?.removeEventListener('abort', abort)
          lane.current = undefined
        }
        signal?.addEventListener('abort', abort, { once: true })
        lane.current = {
          accept(reply) {
            done()
            lane.port.idle?.()
            if (!reply.ok) {
              lane.ir = undefined
              lane.saved = undefined
              reject(new EngineFault(reply.error))
              return
            }
            let result: ReplayResult
            try {
              result = unpack(reply.value.result, saved)
            } catch (error) {
              retire(slot, lane, error)
              reject(error)
              return
            }
            lane.completed++
            lane.ir = ir
            lane.saved = saved
            lane.thread = reply.value.thread
            resolve({
              ...reply.value,
              result,
              slot,
              elapsedMs: performance.now() - started,
              reused,
              reusedSnapshot,
            })
          },
          reject(error) {
            done()
            reject(error)
          },
        }
        try {
          lane.port.send({
            replay,
            ...(!reused && { ir }),
            ...(!reusedSnapshot && { saved }),
          })
        } catch (error) {
          retire(slot, lane, error)
        }
      })
    },
    inspect() {
      return [...lanes].map(([slot, lane]) => ({
        slot,
        thread: lane.thread,
        busy: !!lane.current,
        completed: lane.completed,
      }))
    },
    async close() {
      closed = true
      for (const [slot, lane] of lanes) retire(slot, lane, fault('Closed'))
      await Promise.all([...closing])
    },
  })
}
export type WorldPool = ReturnType<typeof worldPool>
