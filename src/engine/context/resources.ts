import { EngineFault, asIssue, err, issue, ok, type EngineIssue } from '../result.js'
import { releaseOnce } from '../subscription.js'
import { runTask, task, type TaskSpec } from '../tasks.js'

export interface ResourceLease<T> {
  readonly value: T
  release(): void
}
export interface ResourceBinding {
  /** A string-valued output. The host decides which resources may be loaded. */
  key: string
  fallback?: string[]
  policy?: TaskSpec
}
export interface TransitionHost<T> {
  load: (key: string, id: string, signal: AbortSignal) => Promise<ResourceLease<T>>
  boundary?: (signal: AbortSignal) => Promise<void>
  onError?: (error: EngineIssue) => void
  now?: () => number
}

export function cancelled() {
  return new EngineFault(issue('context.cancelled', { phase: 'effect', kind: 'cancelled' }))
}
export async function interruptible<T>(signal: AbortSignal, work: Promise<T>) {
  let stop!: () => void
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(cancelled())
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([interrupted, work])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export interface Slot<T> extends ResourceLease<T> {
  readonly request: string
  readonly selected: string
  retain(): ResourceLease<T>
}

interface Entry<T> {
  controller: AbortController
  count: number
  ready: Promise<ResourceLease<T>>
  acquired?: ResourceLease<T>
}

/** Shared in-flight reads and published resources have the same ownership.
 * A presentation, pending transaction or playing voice may outlive the others. */
export function pool<T>(host: TransitionHost<T>) {
  const entries = new Map<string, Entry<T>>()
  const metrics = { hits: 0, misses: 0, fallbacks: 0, attempts: 0, errors: 0 }
  function report(error: unknown) {
    metrics.errors++
    try {
      host.onError?.(asIssue(error, 'effect', 'context.release'))
    } catch {
      /* cleanup must continue */
    }
  }
  function release(lease: ResourceLease<T>) {
    try {
      lease.release()
    } catch (error) {
      report(error)
    }
  }
  async function load(binding: ResourceBinding, id: string, controller: AbortController) {
    let acquired: ResourceLease<T> | undefined
    const outcome = await runTask<ResourceLease<T>>(
      binding.policy ?? task('context.load'),
      {
        mode: 'read',
        async run({ signal }) {
          metrics.attempts++
          try {
            const lease = await host.load(binding.key, id, signal)
            if (signal.aborted) {
              release(lease)
              return err(signal.reason)
            }
            acquired = lease
            return ok(lease)
          } catch (error) {
            return err(asIssue(error, 'effect', 'context.load'))
          }
        },
      },
      { signal: controller.signal },
    )
    if (!outcome.ok || controller.signal.aborted) {
      if (acquired) release(acquired)
      throw outcome.ok ? cancelled() : new EngineFault(outcome.error)
    }
    return outcome.value
  }

  function start(binding: ResourceBinding, id: string, token: string): Entry<T> {
    const controller = new AbortController()
    const entry: Entry<T> = {
      controller,
      count: 0,
      ready: load(binding, id, controller).then((lease) => {
        if (!entry.count) {
          release(lease)
          throw cancelled()
        }
        entry.acquired = lease
        return lease
      }),
    }
    entries.set(token, entry)
    return entry
  }
  async function acquire(
    binding: ResourceBinding,
    request: string,
    signal: AbortSignal,
  ): Promise<Slot<T>> {
    let reason: unknown
    for (const id of new Set([request, ...(binding.fallback ?? [])])) {
      if (signal.aborted) throw cancelled()
      const token = JSON.stringify([binding.key, id])
      let entry = entries.get(token)
      if (entry) metrics.hits++
      else {
        metrics.misses++
        entry = start(binding, id, token)
      }
      const reserve = () => {
        entry.count++
        return releaseOnce(() => {
          if (--entry.count) return
          entries.delete(token)
          if (entry.acquired) release(entry.acquired)
          else entry.controller.abort()
        })
      }
      const drop = reserve()
      try {
        const { value } = await interruptible(signal, entry.ready)
        if (signal.aborted) throw cancelled()
        if (id !== request) metrics.fallbacks++
        return {
          value,
          request,
          selected: id,
          release: drop,
          retain() {
            return { value, release: reserve() }
          },
        }
      } catch (error) {
        drop()
        if (signal.aborted) throw cancelled()
        reason = error
      }
    }
    throw new EngineFault(
      issue('context.resource', {
        phase: 'effect',
        path: [binding.key],
        context: { request },
        cause: asIssue(reason, 'effect'),
      }),
    )
  }
  return {
    acquire,
    stats() {
      let references = 0
      for (const entry of entries.values()) references += entry.count
      return { ...metrics, references, resources: entries.size }
    },
  }
}
