import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { asIssue, err, ok, type Result } from '../result.js'
import { taskSchema } from '../tasks.js'
import { changesSchema, contextKey, invalid, type ContextChange } from './schema.js'
import type { ContextCommit, ContextRuntime, ContextPreview } from './runtime.js'
import {
  cancelled,
  interruptible,
  pool,
  type ResourceBinding,
  type Slot,
  type TransitionHost,
} from './resources.js'

const resources = z.array(
  z.strictObject({
    key: contextKey,
    fallback: z.array(z.string().min(1)).optional(),
    policy: taskSchema.optional(),
  }),
)
type Mount<T> = { slots: Map<string, Slot<T>>; close: () => void; ready: boolean }
type Need<T> = { mount: Mount<T>; binding: ResourceBinding; request: string }

/** One coordinator per runtime. Mount reserves initial handles; apply prepares
 * every affected mount before publishing a single frame. */
export function transitions<T>(
  live: ContextRuntime,
  bindings: readonly ResourceBinding[],
  host: TransitionHost<T>,
) {
  checkTree(bindings)
  const ir = freeze(resources.parse(bindings))
  if (new Set(ir.map((item) => item.key)).size !== ir.length) invalid('duplicate', ['resources'])
  const cache = pool(host)
  const mounted = new Map<string, Mount<T>>()
  const pending = new Map<string, AbortController>()
  const metrics = { committed: 0, cancelled: 0, failed: 0, refreshed: 0, waitMs: 0 }
  const now = host.now ?? Date.now
  let disposed = false
  function unmount(id: string) {
    const mount = mounted.get(id)
    if (!mount) return
    mounted.delete(id)
    mount.close()
    for (const item of mount.slots.values()) item.release()
    mount.slots.clear()
  }
  function required(preview: ContextPreview, initial?: string) {
    const needs = new Map<string, Need<T>>()
    const ids = initial ? [initial] : preview.result.scopes.map((item) => item.id)
    for (const id of ids) {
      const mount = mounted.get(id)
      if (!mount) continue
      for (const binding of ir) {
        const request = preview.read(id, binding.key)
        if (typeof request !== 'string' || !request.length)
          invalid('resourceId', [id, binding.key], {}, 'runtime')
        if (mount.slots.get(binding.key)?.request !== request)
          needs.set(id + '/' + binding.key, { mount, binding, request })
      }
    }
    return needs
  }
  function slot(id: string, key: string) {
    const current = mounted.get(id)?.slots.get(key)
    if (!current) invalid('notReady', [id, key], {}, 'runtime')
    return current
  }
  async function submit(
    id: string,
    changes: readonly ContextChange[],
    initial: boolean,
    expected?: number,
  ): Promise<Result<ContextCommit>> {
    const controller = new AbortController()
    const signal = controller.signal
    const prepared = new Map<string, Slot<T>>()
    let subscribed: (() => void) | undefined
    const start = now()
    try {
      if (disposed) invalid('disposed', [id], {}, 'runtime')
      const scope = live.scope(id)
      if (initial && mounted.has(id)) invalid('duplicate', [id], {}, 'runtime')
      if (!initial && mounted.get(id)?.ready === false) invalid('notReady', [id], {}, 'runtime')
      checkTree(changes)
      const writes = freeze(changesSchema.parse(changes))
      let preview = scope.preview(writes, { expected })
      const revisions = writes.map(({ key }) => scope.inspect(key).version)
      pending.get(id)?.abort()
      pending.set(id, controller)
      subscribed = scope.onClose(() => controller.abort())
      if (initial)
        mounted.set(id, {
          ready: false,
          slots: new Map(),
          close: scope.onClose(() => unmount(id)),
        })
      let needs = required(preview, initial ? id : undefined)
      while (true) {
        for (const [token, current] of prepared) {
          if (needs.get(token)?.request !== current.request) {
            prepared.delete(token)
            current.release()
          }
        }
        for (const [token, need] of needs) {
          if (prepared.has(token)) continue
          const next = await cache.acquire(need.binding, need.request, signal)
          prepared.set(token, next)
        }
        if (signal.aborted) throw cancelled()
        if (!initial && preview.result.scopes.length && host.boundary)
          await interruptible(signal, host.boundary(signal))
        if (signal.aborted) throw cancelled()
        if (preview.current()) break
        // Counts and other inputs may advance while waiting. Rebase against
        // the latest snapshot but never overwrite a newer write to our keys.
        if (writes.some(({ key }, i) => scope.inspect(key).version !== revisions[i]))
          invalid('stale', [id], {}, 'runtime')
        metrics.refreshed++
        preview = scope.preview(writes, { expected })
        needs = required(preview, initial ? id : undefined)
        if (
          needs.size === prepared.size &&
          [...needs].every(([key, need]) => prepared.get(key)?.request === need.request)
        )
          break
      }
      const old: Slot<T>[] = []
      for (const [token, next] of prepared) {
        const { mount, binding } = needs.get(token)!
        const previous = mount.slots.get(binding.key)
        if (previous) old.push(previous)
        mount.slots.set(binding.key, next)
      }
      prepared.clear()
      if (initial) mounted.get(id)!.ready = true
      // No yield between switching the handles and commit. Host notifications
      // can read the new handles and state together, even if another paint fails.
      try {
        if (preview.result.scopes.length) metrics.committed++
        return ok(preview.commit())
      } finally {
        for (const item of old) item.release()
      }
    } catch (error) {
      if (initial && pending.get(id) === controller) unmount(id)
      if (signal.aborted) {
        metrics.cancelled++
        return err(cancelled().data)
      }
      metrics.failed++
      return err(asIssue(error, 'effect', 'context.transition'))
    } finally {
      subscribed?.()
      if (pending.get(id) === controller) pending.delete(id)
      for (const current of prepared.values()) current.release()
      metrics.waitMs += Math.max(0, now() - start)
    }
  }
  return Object.freeze({
    ir,
    mount: (id: string) => submit(id, [], true),
    apply: (id: string, changes: readonly ContextChange[], expected?: number) =>
      submit(id, changes, false, expected),
    // Notifications may enqueue a follow-up after every receiver of the
    // current commit has observed the same frame.
    enqueue(id: string, changes: readonly ContextChange[]) {
      const target = live.scope(id)
      checkTree(changes)
      const copy = changesSchema.parse(changes)
      return Promise.resolve().then(() => {
        try {
          if (target.generation !== live.scope(id).generation) return err(cancelled().data)
          return submit(id, copy, false)
        } catch (error) {
          return err(asIssue(error))
        }
      })
    },
    resource: (id: string, key: string) => slot(id, key).value,
    selected: (id: string, key: string) => slot(id, key).selected,
    retain: (id: string, key: string) => slot(id, key).retain(),
    cancel(id: string) {
      pending.get(id)?.abort()
    },
    stats: () => ({ ...metrics, ...cache.stats(), pending: pending.size, mounted: mounted.size }),
    dispose() {
      if (disposed) return
      disposed = true
      for (const job of pending.values()) job.abort()
      for (const id of mounted.keys()) unmount(id)
    },
  })
}
