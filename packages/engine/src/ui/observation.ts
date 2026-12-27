/**
 * Share an authorized public observation across UI views. Read and write lifetimes
 * belong to the supplied connection and its owner, not to the rendered component.
 * @module
 */
import { freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, issue } from '../result.js'
import type {
  InterfaceCall,
  InterfaceReply,
  PublicEvents,
  PublicReceipt,
  PublicTarget,
} from '../interface/public.js'

type Source = {
  call(command: InterfaceCall): InterfaceReply
  onReset(listener: () => void): () => void
}
type Sample = { scope: string; value: number; from: number; through: number }
type Snapshot = Readonly<{ target: PublicTarget; stale: boolean; receipt?: PublicReceipt }>

/** Join two authorized samples of the same quantity, entity and run only in their common interval. */
export function sampledRatio(current: Sample, maximum: Sample) {
  if (!current.scope || current.scope !== maximum.scope) return null
  if (
    ![current.value, maximum.value, current.from, current.through, maximum.from, maximum.through].every(
      Number.isFinite,
    )
  )
    return null
  const from = Math.max(current.from, maximum.from),
    through = Math.min(current.through, maximum.through)
  if (from > through || maximum.value <= 0 || current.value < 0 || current.value > maximum.value)
    return null
  return Object.freeze({ from, through, ratio: current.value / maximum.value })
}

function reject(code: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection' }))
}

/** Open one external store per authorized connection and target. Refresh explicitly at the
 * owner's publication boundary. Reading the last snapshot never submits or confirms a request. */
export function observeInterface(client: Source, id: string) {
  const listeners = new Set<() => void>()
  const counters = { checks: 0, snapshots: 0, submissions: 0, notifications: 0, discarded: 0 }
  let epoch = 0,
    closed = false,
    revision = 0
  let snapshot: Snapshot | null = null,
    cursor: string | undefined
  function publish(next: Snapshot | null) {
    if (snapshot === next) return
    snapshot = next
    const cycle = ++revision
    for (const listener of [...listeners]) {
      if (cycle !== revision) break
      if (!listeners.has(listener)) continue
      counters.notifications++
      try {
        listener()
      } catch {
        /* Revocation must reach every remaining consumer. */
      }
    }
  }
  function reset() {
    epoch++
    cursor = undefined
    publish(null)
  }
  const detach = client.onReset(reset)
  function read<T>(command: InterfaceCall): T {
    if (closed) reject('ui.closed')
    const start = epoch
    counters.checks++
    const reply = client.call(command)
    if (start !== epoch || closed) {
      counters.discarded++
      reject('ui.stale')
    }
    if (!reply.ok) reject(reply.error.code)
    return reply.value as T
  }
  function refresh() {
    const start = epoch
    const result = attempt(() => {
      const target = read<PublicTarget>({ op: 'get', id })
      const ref = target.requests.at(-1)
      const receipt = ref ? read<PublicReceipt>({ op: 'request', ref }) : undefined
      return { target, receipt }
    })
    if (!result.ok) {
      if (start === epoch) {
        // Only an explicitly transient failure under unchanged authority may retain a value.
        if (result.error.code === 'interface.temporary' && snapshot) {
          if (!snapshot.stale) publish(Object.freeze({ ...snapshot, stale: true }))
        } else reset()
      }
      return result
    }
    const { target: next, receipt } = result.value
    const prior = snapshot?.target
    if (
      snapshot &&
      !snapshot.stale &&
      prior &&
      prior.view === next.view &&
      prior.basis === next.basis &&
      prior.canSubmit === next.canSubmit &&
      prior.eventCursor === next.eventCursor &&
      sameData(prior.requests, next.requests) &&
      sameData(snapshot.receipt ?? null, receipt ?? null)
    )
      return { ok: true as const, value: prior }
    cursor ??= next.eventCursor
    counters.snapshots++
    const target = Object.isFrozen(next) ? next : freeze(structuredClone(next))
    publish(
      Object.freeze({
        target,
        stale: false,
        ...(receipt ? { receipt: freeze(structuredClone(receipt)) } : {}),
      }),
    )
    return attempt(() => {
      if (start !== epoch || snapshot?.target !== target) reject('ui.stale')
      return target
    })
  }
  function submit(expected: PublicTarget, action: string, value: number) {
    return attempt(() => {
      const current = snapshot?.target
      if (
        !current ||
        snapshot?.stale ||
        current !== expected ||
        !current.canSubmit ||
        !current.basis ||
        !Object.hasOwn(current.view.actions, action)
      )
        reject('ui.denied')
      const limits = current.view.actions[action].value
      if (!Number.isSafeInteger(value) || value < limits.min || value > limits.max) reject('ui.range')
      const command = {
        op: 'run' as const,
        id,
        action,
        value,
        basis: current.basis,
        inputId: 'in-' + crypto.randomUUID().replaceAll('-', ''),
      }
      counters.submissions++
      const receipt = read<PublicReceipt>(command)
      return { command, receipt }
    })
  }
  return {
    id,
    refresh,
    submit,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (closed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    receipt: (ref: string) =>
      attempt(() => {
        if (!snapshot || snapshot.stale || !snapshot.target.requests.includes(ref)) reject('ui.denied')
        return read<PublicReceipt>({ op: 'request', ref })
      }),
    /** Consume each already-public event once. A history view only reads the retained prefix. */
    consume: () =>
      attempt(() => {
        if (!snapshot || snapshot.stale || !cursor) reject('ui.denied')
        const page = read<PublicEvents>({ op: 'events', id, after: cursor })
        cursor = page.next
        return page.events
      }),
    inspect: () => ({ ...counters, subscriptions: listeners.size, epoch }),
    dispose() {
      if (closed) return
      closed = true
      detach()
      reset()
      listeners.clear()
    },
  }
}
