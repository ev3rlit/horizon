import { checkTree, freeze } from '../declarations.js'
import { compileGameResult, type SimulationOptions, type Observers } from '../composition/simulation.js'
import { keyOf } from '../composition/plan.js'
import { attempt, EngineFault } from '../result.js'
import { bindFields, problem } from './contracts.js'
import { networkSchema, type Field } from './schema.js'
import { bindActions } from './actions.js'
import { createHost } from './server.js'
import { rooms } from './room.js'
import type { SaveStore } from '../persistence/store.js'
export { roomSchema, type RoomState, type QueuedOutput } from './room-state.js'
export type { Room } from './room.js'
export * from './schema.js'
export * from './client.js'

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
export function compileNetwork(document: unknown) {
  checkTree(document)
  const ir = freeze(networkSchema.parse(document))
  const compiled = compileGameResult(ir.game)
  if (!compiled.ok) throw new EngineFault({ ...compiled.error, path: ['game', ...compiled.error.path] })
  const game = compiled.value
  const fields = bindFields(game, ir)
  const actions = bindActions(game, ir)
  ir.fields.forEach(({ signal, authority }, i) => {
    if (authority.kind === 'server') return
    const path = ['fields', i, 'authority'],
      name = keyOf(signal)
    const rules = game.graph.rules.filter(
      (rule) =>
        rule.entity === signal.entity &&
        rule.trigger.kind === 'event' &&
        rule.trigger.name === authority.event,
    )
    if (!rules.length) problem('network.event', [...path, 'event'], name)
    const writes = new Set(rules.flatMap((rule) => rule.writes))
    if (!writes.has(name)) problem('network.write', path, name)
    for (const target of writes) {
      const targetPolicy = fields.get(target)?.field.authority
      if (
        targetPolicy?.kind !== 'client' ||
        targetPolicy.peer !== authority.peer ||
        targetPolicy.event !== authority.event ||
        fields.get(target)?.field.signal.entity !== signal.entity
      )
        problem('network.write', path, target)
    }
  })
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
export const compileNetworkResult = (source: unknown) =>
  attempt(() => compileNetwork(source), 'compile', 'network.invalid')
export type NetworkPlan = ReturnType<typeof compileNetwork>
export type NetworkHost = ReturnType<NetworkPlan['server']>

export * from './transport.js'

export * from './channel.js'
