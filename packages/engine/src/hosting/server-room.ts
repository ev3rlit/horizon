import { attempt, err, issue, ok, type Result } from '../result.js'
import type {
  CommandConnection,
  CommandLookup,
  CommandReply,
  CommandRequest,
  CommandScope,
} from './commands.js'
import type { HostedRoom } from './index.js'
import type { Spectator, SpectatorCursor, SpectatorFrame } from './spectator.js'

type MaybeAsync<T> = T | Promise<T>
export type PlayIdentity = Readonly<{ scope: CommandScope; epoch: number }>

/** The trusted server owns assignment. Only serializable messages cross a worker boundary. */
export interface ServerRoom {
  /** Join or resume an already authenticated participant for this seat and peer. */
  join(seat: string, peer: string, participantId?: string): MaybeAsync<Result<PlayIdentity>>
  /** Exchange one original submission or query while preserving the connection scope. */
  exchange(seat: string, input: CommandRequest | CommandLookup): MaybeAsync<Result<CommandReply>>
  /** Project a single confirmed state for the server-assigned audience. */
  poll(seat: string, peer: string, after?: SpectatorCursor): MaybeAsync<Result<SpectatorFrame>>
  /** Retire the seat and drop all views for its previous occupant. */
  revoke(seat: string): MaybeAsync<Result<void>>
  /** Close a feed without retiring the participant or cancelling admitted commands. */
  detach?(seat: string): MaybeAsync<void>
  /** Finish the room's own shutdown and release the resources it owns. */
  close(): MaybeAsync<Result<void>>
}

const deny = () => err(issue('hosting.authority', { kind: 'rejection' }))

/** Adapt an existing in-memory room to a server. The caller retains exclusive control of its clock. */
export function serveRoom(room: HostedRoom): ServerRoom {
  const players = new Map<string, { peer: string; connection: CommandConnection }>()
  const feeds = new Map<string, { peer: string; view: Spectator }>()
  function detach(seat: string) {
    feeds.get(seat)?.view.close()
    feeds.delete(seat)
    players.get(seat)?.connection.close()
  }
  return {
    join(seat, peer, participantId) {
      const previous = players.get(seat)
      if (
        !room.commands ||
        (participantId !== undefined &&
          (previous?.peer !== peer || previous.connection.scope.participantId !== participantId))
      )
        return deny()
      const result =
        participantId === undefined
          ? room.commands.join(seat, peer)
          : room.commands.reconnect(participantId)
      if (!result.ok) return result
      detach(seat)
      players.set(seat, { peer, connection: result.value })
      const { scope, epoch } = result.value
      return ok({ scope, epoch })
    },
    exchange(seat, input) {
      return players.get(seat)?.connection.exchange(input) ?? deny()
    },
    poll(seat, peer, after) {
      let feed = feeds.get(seat)
      if (!feed) {
        const r = room.watch(seat, peer)
        if (!r.ok) return r
        feed = { peer, view: r.value }
        feeds.set(seat, feed)
      }
      return feed.peer === peer ? feed.view.poll(after) : deny()
    },
    detach,
    revoke(seat) {
      detach(seat)
      players.delete(seat)
      return attempt(() => room.revoke(seat))
    },
    close() {
      for (const seat of feeds.keys()) detach(seat)
      players.clear()
      return room.close()
    },
  }
}
