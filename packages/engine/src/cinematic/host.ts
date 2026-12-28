/** Acknowledgement-aware command delivery over an authenticated engine host, independent of presentation.
 * @module
 */
import type { CommandLookup, CommandReply, CommandRequest, CommandScope } from '../hosting/index.js'
import { digest, snapshot } from './data.js'
import { ok, fail, type Result } from './result.js'

export type BusinessKey = readonly string[]
export type Intent = Readonly<{ key: BusinessKey; id: string; value?: CommandRequest['value'] }>
export type Original = Readonly<{ key: BusinessKey; fingerprint: string; request: CommandRequest }>
/** The business fingerprint survives reconnection. The checksum binds the entire ordered journal. */
export type SavedOriginal = Original & Readonly<{ checksum: string }>
export type Applied = Readonly<{ key: BusinessKey; fingerprint: string; result: unknown }>
export type Receipt = Readonly<{
  original: Original
  status: 'accepted' | 'applied' | 'rejected' | 'cancelled' | 'notAccepted'
  result?: unknown
}>
type Pending<T> = T | Promise<T>
export type Connection = Readonly<{
  scope: CommandScope
  epoch: number
  exchange: (message: CommandRequest | CommandLookup) => Pending<Result<CommandReply>>
}>
/** Read from the game's own durable state, where the business key and action have a single commit boundary. */
export type Receiver = (original: Original) => Pending<Result<Applied | undefined>>
type Entry = { original: Original; receipt?: Receipt; pending?: Promise<Result<Receipt>> }

const positive = (value: number) => Number.isSafeInteger(value) && value > 0
const name = (value: unknown) => typeof value === 'string' && value.trim().length > 0
const validKey = (key: BusinessKey) => Array.isArray(key) && key.length > 0 && key.every(name)
function validRequest(r: CommandRequest) {
  return (
    r.kind === 'submit' &&
    r.version === 2 &&
    positive(r.epoch) &&
    positive(r.sequence) &&
    positive(r.scope.ownerTerm) &&
    positive(r.scope.generation) &&
    [r.id, r.scope.roomId, r.scope.participantId, r.scope.session].every(name)
  )
}
function stamp(command: Intent) {
  return digest([command.id, command.value ?? null])
}
function sameActor(a: CommandScope, b: CommandScope) {
  // A durable restart changes session/term but preserves the authenticated participant ID.
  return (
    a.roomId === b.roomId &&
    a.participantId === b.participantId &&
    (a.ownerTerm < b.ownerTerm ||
      (a.ownerTerm === b.ownerTerm && a.generation === b.generation && a.session === b.session))
  )
}

/** Bind a journal to an authenticated receiver. Keep originals across reconnects, never serialize capabilities. */
export function journal(receiver: Receiver) {
  const entries = new Map<string, Entry>()
  let recoveryRequired = false
  function apply(entry: Entry, receipt: Receipt) {
    const copy = snapshot(receipt)
    entry.receipt = copy
    return ok(copy)
  }
  async function exchange(
    entry: Entry,
    connection: Connection,
    send: boolean,
  ): Promise<Result<Receipt>> {
    const { original } = entry
    const { request } = original
    const { epoch, scope } = connection
    const reply = await connection.exchange(
      send ? request : { kind: 'lookup', version: 2, scope, epoch, request },
    )
    if (!reply.ok) return reply
    const r = reply.value
    if (
      r.epoch !== epoch ||
      r.sequence !== request.sequence ||
      r.requestEpoch !== request.epoch ||
      digest(r.scope) !== digest(scope)
    )
      return fail('stale')
    if (r.kind === 'accepted' || r.kind === 'notAccepted')
      return apply(entry, { original, status: r.kind })
    if (r.kind === 'final' && r.status !== 'applied') return apply(entry, { original, status: r.status })
    // Also resolve expired and unknown transport envelopes through the authoritative game journal.
    const read = await receiver(original)
    if (!read.ok || !read.value) return fail('uncertain')
    if (
      digest(read.value.key) !== digest(original.key) ||
      read.value.fingerprint !== original.fingerprint
    )
      return fail('conflict')
    return apply(entry, { original, status: 'applied', result: read.value.result })
  }
  function issue(entry: Entry, c: Connection, send: boolean): Promise<Result<Receipt>> {
    if (!sameActor(entry.original.request.scope, c.scope)) return Promise.resolve(fail('authority'))
    if (entry.pending) return entry.pending
    if (entry.receipt && ['applied', 'cancelled', 'rejected'].includes(entry.receipt.status))
      return Promise.resolve(ok(entry.receipt))
    const result = Promise.resolve()
      .then(() => exchange(entry, c, send))
      .catch(() => fail('uncertain'))
      .finally(() => {
        delete entry.pending
      })
    entry.pending = result
    return result
  }
  /** Submit one immutable action. A repeat can only look up the original unless non-admission was proven. */
  async function submit(
    c: Connection,
    intent: Intent,
    sequence: number,
    signal?: AbortSignal,
  ): Promise<Result<Receipt>> {
    if (signal?.aborted) return fail('cancelled')
    if (recoveryRequired) return fail('checkpoint')
    try {
      const input = snapshot(intent)
      if (!validKey(input.key) || !positive(sequence)) return fail('range')
      const k = digest(input.key)
      const prior = entries.get(k)
      const fingerprint = stamp(input)
      if (prior) {
        if (!sameActor(prior.original.request.scope, c.scope)) return fail('authority')
        if (prior.original.fingerprint !== fingerprint) return fail('conflict')
        if (prior.receipt?.status !== 'notAccepted' || prior.pending) return issue(prior, c, false)
      }
      const request: CommandRequest = {
        kind: 'submit',
        version: 2,
        scope: c.scope,
        epoch: c.epoch,
        sequence,
        id: input.id,
        ...(input.value === undefined ? {} : { value: input.value }),
      }
      if (!validRequest(request)) return fail('schema')
      const entry = { original: snapshot({ key: input.key, fingerprint, request }) }
      entries.set(k, entry)
      return issue(entry, c, true)
    } catch {
      return fail('schema')
    }
  }
  /** Query over the new connection while preserving the entire original envelope. */
  async function lookup(c: Connection, key: BusinessKey): Promise<Result<Receipt>> {
    try {
      const original = snapshot(key)
      if (!validKey(original)) return fail('schema')
      const entry = entries.get(digest(original))
      return entry ? issue(entry, c, false) : fail('uncertain')
    } catch {
      return fail('schema')
    }
  }
  /** Save only original requests; positive results must be re-established on the recovering host. */
  function save(): readonly SavedOriginal[] {
    const originals = [...entries.values()].map(({ original }) => original)
    const checksum = digest(originals)
    return snapshot(originals.map((original) => ({ ...original, checksum })))
  }
  /** Restore a complete caller-side journal once. Rejecting a checkpoint blocks sends until recovery. */
  function restore(originals: readonly SavedOriginal[]): Result<void> {
    if (entries.size) return fail('conflict')
    recoveryRequired = true
    try {
      if (!Array.isArray(originals)) return fail('checkpoint')
      const saved = snapshot(originals)
      const ordered = saved.map(({ checksum: _, ...original }) => original)
      const checksum = digest(ordered)
      if (saved.some((entry) => entry.checksum !== checksum)) return fail('checkpoint')
      const next = new Map<string, Entry>()
      for (const original of ordered) {
        const { request, key, fingerprint } = original
        const k = digest(key)
        if (
          next.has(k) ||
          !validRequest(request) ||
          !validKey(key) ||
          stamp({ key, id: request.id, value: request.value }) !== fingerprint
        )
          return fail('checkpoint')
        next.set(k, { original: Object.freeze(original) })
      }
      for (const [k, e] of next) entries.set(k, e)
      recoveryRequired = false
      return ok(undefined)
    } catch {
      return fail('checkpoint')
    }
  }
  return Object.freeze({ submit, lookup, save, restore })
}
export type Journal = ReturnType<typeof journal>
/** Send through an explicitly granted journal only. */
export const submit = (
  book: Journal,
  c: Connection,
  intent: Intent,
  sequence: number,
  signal?: AbortSignal,
) => book.submit(c, intent, sequence, signal)
/** Reconcile one business key without issuing another game command. */
export const lookup = (book: Journal, c: Connection, key: BusinessKey) => book.lookup(c, key)
