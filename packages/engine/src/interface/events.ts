import { id } from '../identifier.js'
import type { PublicEvents } from './public.js'

type Notice = PublicEvents['events'][number]
type Position = WeakMap<object, string>

/** Retain one ordered, already-public publisher stream per run and generation.
 * Use a fresh scope object for each authenticated policy and forget it on revocation. */
export function createInterfaceEvents(capacity = 64) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 65536)
    throw new RangeError('interface.eventCapacity')

  // Each boundary is valid until an event *after* that boundary is evicted.
  const history: { event: Notice; after: Position }[] = []
  let start: Position = new WeakMap()
  let stream: string | undefined
  let lastBatch = 0
  let lastIndex = -1

  /** Append a committed publication once, even when an acknowledgement is lost past retention. */
  function publish({ key, kind }: Notice) {
    const [source, round, item] = key.split('.')
    const batch = Number(round)
    const index = Number(item)
    if (
      !id.safeParse(source).success ||
      !id.safeParse(kind).success ||
      (stream !== undefined && stream !== source) ||
      !Number.isSafeInteger(batch) ||
      batch < 1 ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      key !== `${source}.${batch}.${index}`
    )
      throw new RangeError('interface.publication')

    // First deliveries arrive in publisher order. Only retries can move backwards.
    if (batch < lastBatch || (batch === lastBatch && index <= lastIndex)) return
    stream = source
    lastBatch = batch
    lastIndex = index
    history.push({ event: Object.freeze({ key, kind }), after: new WeakMap() })
    if (history.length > capacity) start = history.shift()!.after
  }

  /** Issue an opaque checkpoint for this scope without acknowledging any events. */
  function cursor(scope: object) {
    const end = history.at(-1)?.after ?? start
    const prior = end.get(scope)
    if (prior) return prior
    const token = globalThis.crypto.randomUUID()
    end.set(scope, token)
    return token
  }

  /** Return the retained suffix or require resynchronization for an unknown boundary. */
  function read(scope: object, after?: string): PublicEvents | undefined {
    let offset = 0
    if (after !== undefined && start.get(scope) !== after) {
      const i = history.findIndex((row) => row.after.get(scope) === after)
      if (i < 0) return
      offset = i + 1
    }
    const events = Object.freeze(history.slice(offset).map((row) => row.event))
    return Object.freeze({ events, next: cursor(scope) })
  }

  /** Invalidate all outstanding cursors held by one connection. */
  function forget(scope: object) {
    start.delete(scope)
    for (const row of history) row.after.delete(scope)
  }

  return Object.freeze({ publish, cursor, read, forget })
}
