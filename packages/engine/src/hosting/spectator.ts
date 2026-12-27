import type { Ref } from '../composition/schema.js'
import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { replica } from '../network/client.js'
import type { Column } from '../network/index.js'
import { projectPacket } from '../network/projection.js'
import type { Declared, Packet } from '../network/schema.js'
import { asIssue, EngineFault, err, issue, ok, type Result } from '../result.js'

export type SpectatorCursor = Readonly<Pick<Packet, 'session' | 'epoch' | 'cursor'>>
type Address = Readonly<{ roomId: string; ownerTerm: number; generation: number }>
export type SpectatorFrame = Readonly<{
  point: Address & Readonly<{ steps: number; positionUs: number }>
  state: 'live' | 'halted'
  packet: Packet
}>

export interface Spectator {
  /** Read a snapshot, or the changes since the last acknowledged frame of this connection. */
  poll(after?: SpectatorCursor): Result<SpectatorFrame>
  /** Drop only this connection and its samples. Repeated calls are safe. */
  close(): void
}

export interface SpectatorView {
  /** Apply an original in-process frame issued for this connection. */
  accept(frame: SpectatorFrame): Result<boolean>
  /** Read the last accepted value, if still visible to this viewer. */
  read(field: Ref): number | undefined
  readonly after: SpectatorCursor | undefined
}

const views = new WeakMap<Spectator, SpectatorView>()

/** Get the local read-only replica. Revoking the connection clears even previously displayed values. */
export function spectatorView(connection: Spectator): SpectatorView {
  const view = views.get(connection)
  if (!view) throw new EngineFault(issue('hosting.authority', { kind: 'rejection' }))
  return view
}

type End = 'closed' | 'stale'
type Read = () => {
  steps: number
  positionUs: number
  halted: boolean
  values: readonly number[]
}

// No runtime context, event value or underlying failure leaves the host.
function deny(reason: End | 'unavailable' | 'busy' | 'authority' | 'baseline') {
  return err(issue('hosting.' + reason, { kind: 'rejection' }))
}

function cursorStatus(value: unknown, session: string, epoch: number, cursor: number) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid'
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return 'invalid'
  const keys = Reflect.ownKeys(value)
  if (keys.length !== 3) return 'invalid'
  let current = true
  for (const key of keys) {
    if (key !== 'session' && key !== 'epoch' && key !== 'cursor') return 'invalid'
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return 'invalid'
    if (field.value !== (key === 'session' ? session : key === 'epoch' ? epoch : cursor)) current = false
  }
  // Exact matches have only the three known scalars. Preserve the complete
  // data check for mismatches before allowing a snapshot resync.
  if (current) return 'current'
  checkTree(value)
  return 'resync'
}

type Feed = {
  address: Address
  columns: readonly Column[]
  read: Read
  remove: () => void
}

// Keep the connection capability separate from all room and world operations.
// Dropping the feed releases the source and other slots even if a client retains this object.
function connect(peer: string, epoch: number, source: Feed) {
  let feed: Feed | undefined = source
  const session = 'spectator-' + source.address.ownerTerm + '-' + epoch
  const client = replica(peer)
  const issued = new WeakSet<SpectatorFrame>()
  let cursor = 0
  let last: Map<string, Declared> | undefined
  let lastPoint: SpectatorFrame['point'] | undefined
  let ended: End = 'closed'
  let polling = false

  function end(reason: End) {
    if (!feed) return
    ended = reason
    feed.remove()
    feed = undefined
    last = undefined
    lastPoint = undefined
    client.disconnect()
  }

  function poll(after?: SpectatorCursor): Result<SpectatorFrame> {
    if (!feed) return deny(ended)
    if (polling) return deny('busy')
    polling = true
    try {
      let base: number | undefined
      if (after !== undefined) {
        try {
          const status = cursorStatus(after, session, epoch, cursor)
          if (status === 'invalid') return deny('authority')
          if (status === 'current') base = cursor
        } catch {
          return deny('authority')
        }
      }
      if (!feed) return deny(ended)
      const { columns, address, read } = feed
      const { steps, positionUs, halted, values } = read()
      // A feed is bound to one owner, generation, policy and recipient. A
      // repeat still checks the live gate and observes a transition to halted.
      const point =
        lastPoint?.steps === steps && lastPoint.positionUs === positionUs
          ? lastPoint
          : Object.freeze({ ...address, steps, positionUs })
      const next = projectPacket({
        columns,
        read: (_, i) => values[i],
        peer,
        session,
        epoch,
        cursor,
        tick: positionUs,
        after: base,
        samePoint: point === lastPoint,
        last,
      })
      if (!feed) return deny(ended)
      // Both components are already frozen, including all packet fields.
      const frame: SpectatorFrame = Object.freeze({
        point,
        state: halted ? 'halted' : 'live',
        packet: next.packet,
      })
      issued.add(frame)
      cursor = next.packet.cursor
      last = next.last
      lastPoint = point
      return ok(frame)
    } catch (error) {
      if (!feed) return deny(ended)
      return deny(asIssue(error).code === 'world.busy' ? 'busy' : 'unavailable')
    } finally {
      polling = false
    }
  }

  const connection = Object.freeze({ poll, close: () => end('closed') })
  const view: SpectatorView = {
    accept(frame) {
      if (!feed) return deny(ended)
      if (!issued.has(frame)) return deny('stale')
      const result = client.accept(frame.packet)
      return result.ok ? ok(result.value.applied) : deny('baseline')
    },
    read: client.read,
    get after() {
      if (!client.online) return
      return Object.freeze({ session, epoch, cursor: client.cursor })
    },
  }
  views.set(connection, Object.freeze(view))
  return { connection, end }
}

export function audience(address: Address, columns: readonly Column[], read: Read) {
  const seats = new Map<string, ReturnType<typeof connect>>()
  let epoch = 0
  let ended: End | undefined

  return {
    watch(seat: string, peer: string): Result<Spectator> {
      if (ended) return deny(ended)
      if (!id.safeParse(seat).success) return deny('authority')
      // Only a trusted adapter can assign the seat and the audience. A failed
      // reassignment must not leave the old connection authorized.
      seats.get(seat)?.end('stale')
      if (!id.safeParse(peer).success) return deny('authority')
      try {
        if (read().halted) return deny('unavailable')
      } catch (error) {
        return deny(asIssue(error).code === 'world.busy' ? 'busy' : 'unavailable')
      }
      const next = connect(peer, ++epoch, { address, columns, read, remove: () => seats.delete(seat) })
      seats.set(seat, next)
      return ok(next.connection)
    },
    revoke(seat: string) {
      seats.get(seat)?.end('stale')
    },
    count: () => seats.size,
    end(reason: End) {
      if (ended) return
      ended = reason
      for (const active of seats.values()) active.end(reason)
    },
  }
}
