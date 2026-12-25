/**
 * Run a game on a server and replicate it to clients, with input authority, visibility and
 * transports.
 * @module
 */
import type { CompileOptions } from '../composition/algebra.js'
import { attempt } from '../result.js'
import type { SimulationOptions, Observers } from '../composition/simulation.js'
import type { Field } from './schema.js'
import { linkNetwork } from './link.js'
export { inspectRoom, projectRoom, type RoomSummary } from './room-inspect.js'
import { createHost } from './server.js'
import { rooms } from './room.js'
import type { SaveStore } from '../persistence/store.js'
export { roomSchema, type RoomState, type QueuedOutput } from './room-state.js'
export type { Room } from './room.js'
export * from './schema.js'
export * from './client.js'
export * from './context.js'

export type Column = {
  name: string
  field: Field
  audience?: ReadonlySet<string>
  linear: boolean
  interval: number
  step?: number
}
/** Peers can submit a bound field input or a granted domain command.
 * Events, targets, collision geometry and rules stay on the host. */
export function compileNetwork(document: unknown, options?: CompileOptions) {
  const { ir, game, fields, actions } = linkNetwork(document, options)
  return Object.freeze({
    ir,
    graph: game.graph,
    rooms: (store: SaveStore) => rooms({ ir, game, fields, actions }, store),
    game,
    server: (session: string, options: SimulationOptions = {}) =>
      createHost(game, fields, actions, session, options),
    // Only the game is durable. A new session owns fresh peer epochs,
    // delivery windows and outgoing packet cursors.
    resume: (session: string, snapshot: unknown, observers: Observers = {}) =>
      attempt(
        () => createHost(game, fields, actions, session, observers, { snapshot }),
        'validation',
        'network.resume',
      ),
  })
}
export const compileNetworkResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileNetwork(source, options), 'compile', 'network.invalid')
export type NetworkPlan = ReturnType<typeof compileNetwork>
export type NetworkHost = ReturnType<NetworkPlan['server']>

export * from './transport.js'

export * from './channel.js'
