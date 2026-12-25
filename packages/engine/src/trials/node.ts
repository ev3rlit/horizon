/**
 * Run trials in parallel on Node.js worker threads.
 * @module
 */
import { Worker } from 'node:worker_threads'
import { EngineFault, issue } from '../result.js'
import { maxTrialWorkers, trustedPartition, type TrialPool } from './dispatch.js'
import type { Trials } from './schema.js'

function start(slot: number, workerData: Trials | null) {
  const entry = new URL(
    import.meta.url.endsWith('.ts') ? './node-worker.ts' : './node-worker.js',
    import.meta.url,
  )
  // A file entry cannot inherit --input-type from a stdin/eval host.
  const fromString = process.execArgv.some((a) => a === '--input-type' || a.startsWith('--input-type='))
  return new Worker(entry, {
    name: 'trials-' + slot,
    workerData,
    ...(fromString && { execArgv: entry.pathname.endsWith('.ts') ? ['--import', 'tsx'] : [] }),
  })
}

const exited = (code: number) =>
  new EngineFault(issue('worker.exit', { phase: 'effect', context: { code } }))

/** One-shot adapter. Await exit on every path. */
export function nodeWorkers(size: number): TrialPool {
  return Object.freeze<TrialPool>({
    size,
    run(part, ctx, slot) {
      return new Promise((resolve, reject) => {
        const worker = start(slot, part)
        ctx.defer(async () => {
          await worker.terminate()
        })
        worker.once('message', resolve)
        worker.once('messageerror', reject)
        worker.once('error', reject)
        worker.once('exit', (code) => reject(exited(code)))
      })
    },
  })
}

type Job = {
  partition: Trials
  resolve: (result: unknown) => void
  reject: (error: unknown) => void
}
type Lane = {
  worker: Worker
  current?: Job
  previous?: WeakRef<Trials>
  stopping?: Promise<void>
  completed: number
  reused: number
}
export interface NodeTrialPool extends TrialPool {
  close(): Promise<void>
  inspect(): readonly Readonly<{
    slot: number
    threadId: number
    busy: boolean
    completed: number
    reused: number
  }>[]
}

/** Reuse a worker and one linked plan per lane across successive dispatches.
 * A worker never accepts overlapping requests. Cancellation retires a busy
 * lane before a future dispatch can reuse it, even if a late reply is in flight. */
export function nodeTrialPool(size: number): NodeTrialPool {
  if (!Number.isSafeInteger(size) || size < 1 || size > maxTrialWorkers)
    throw new EngineFault(
      issue('trial.size', { phase: 'validation', kind: 'rejection', path: ['size'] }),
    )
  const lanes = new Map<number, Lane>()
  let closed = false
  function stop(lane: Lane) {
    return (lane.stopping ??= lane.worker.terminate().then(() => {}))
  }
  function open(slot: number) {
    const worker = start(slot, null)
    const lane: Lane = { worker, completed: 0, reused: 0 }
    lanes.set(slot, lane)
    function fail(error: unknown) {
      lane.current?.reject(error)
      lane.current = undefined
      lane.previous = undefined
    }
    function broken(error: unknown) {
      fail(error)
      void stop(lane)
    }
    worker.on('error', broken)
    worker.on('messageerror', broken)
    worker.once('exit', (code) => {
      fail(exited(code))
      if (lanes.get(slot) === lane) lanes.delete(slot)
    })
    worker.on('message', (result) => {
      const job = lane.current
      if (!job || lane.stopping) return
      if (lane.previous?.deref() === job.partition) lane.reused++
      lane.previous = trustedPartition(job.partition) ? new WeakRef(job.partition) : undefined
      lane.current = undefined
      lane.completed++
      worker.unref()
      job.resolve(result)
    })
    return lane
  }
  function resident(lane: Lane | undefined, part: Trials) {
    return !!lane && !lane.current && !lane.stopping && lane.previous?.deref() === part
  }
  return Object.freeze<NodeTrialPool>({
    size,
    prepared: (part, slot) => resident(lanes.get(slot), part),
    run(part, ctx, slot) {
      return new Promise((resolve, reject) => {
        if (closed) throw new EngineFault(issue('worker.closed', { phase: 'effect' }))
        if (ctx.signal.aborted) throw new EngineFault(ctx.signal.reason)
        if (!Number.isInteger(slot) || slot < 0 || slot >= size)
          throw new EngineFault(issue('worker.slot', { phase: 'validation' }))
        const lane = lanes.get(slot) ?? open(slot)
        if (lane.current || lane.stopping)
          throw new EngineFault(
            issue('worker.busy', { phase: 'effect', kind: 'rejection', context: { slot } }),
          )
        const reuse = resident(lane, part)
        const job = { partition: part, resolve, reject }
        lane.current = job
        lane.worker.ref()
        function cancel() {
          if (lane.current === job) void stop(lane)
        }
        ctx.signal.addEventListener('abort', cancel, { once: true })
        ctx.defer(async () => {
          ctx.signal.removeEventListener('abort', cancel)
          if (lane.current === job || lane.stopping) await stop(lane)
        })
        lane.worker.postMessage(reuse ? { repeat: true } : { repeat: false, part })
      })
    },
    async close() {
      closed = true
      await Promise.all([...lanes.values()].map(stop))
    },
    inspect() {
      return Object.freeze(
        [...lanes].map(([slot, lane]) =>
          Object.freeze({
            slot,
            threadId: lane.worker.threadId,
            busy: !!lane.current,
            completed: lane.completed,
            reused: lane.reused,
          }),
        ),
      )
    },
  })
}
