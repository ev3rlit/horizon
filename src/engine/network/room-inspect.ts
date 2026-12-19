import { EngineFault, attempt, type Result, type EngineIssue } from '../result.js'
import { linkNetwork } from './link.js'
import { roomData, validateHistory } from './room-state.js'
import { createHost } from './server.js'
import type { Packet } from './schema.js'

export type RoomSummary = {
  slot: string
  revision: number
  peers: number
  receipts: number
  pending: number
}
type Inspection = {
  room: RoomSummary
  entities: number
  rules: number
  time: number
  outputs: number
  recovered: number
}
function located(error: EngineIssue): EngineIssue {
  return {
    ...error,
    path: [error.path[0] === 'game' ? 'snapshot' : 'policy', ...error.path],
    ...(error.cause && { cause: located(error.cause) }),
  }
}

/** Validate a detached file with no store or sockets. The private policies,
 * past receipts and queued effects never become part of the public packet. */
function review<T>(
  input: unknown,
  through: number | undefined,
  select: (host: ReturnType<typeof createHost>, info: Inspection) => T,
): Result<T> {
  return attempt(
    () => {
      const state = roomData(input)
      const linked = attempt(
        () => linkNetwork({ ...state.policy, game: state.snapshot.game }),
        'compile',
        'network.invalid',
      )
      if (!linked.ok) throw new EngineFault(located(linked.error))
      const { game, fields, actions } = linked.value
      const peers = validateHistory(linked.value, state)
      let outputs = 0,
        recovered = 0
      const host = createHost(
        game,
        fields,
        actions,
        'inspector',
        {
          onEmit: () => outputs++,
          onError: () => recovered++,
        },
        { snapshot: state.snapshot },
        peers,
      )
      try {
        if (through !== undefined) {
          const step = host.advanceTo(through)
          if (!step.ok) throw new EngineFault(step.error)
        }
        return select(host, {
          room: {
            slot: state.slot,
            revision: state.revision,
            peers: state.history.length,
            receipts: state.history.reduce((total, p) => total + p.deliveries.length, 0),
            pending: state.outbox.length,
          },
          entities: game.ir.entities.length,
          rules: game.graph.rules.length,
          time: host.tick / 1e6,
          outputs,
          recovered,
        })
      } finally {
        host.dispose()
      }
    },
    'validation',
    'network.invalidRoom',
  )
}
export function inspectRoom(input: unknown, through?: number): Result<Inspection> {
  return review(input, through, (_, info) => info)
}
export function projectRoom(input: unknown, peer: string, through?: number): Result<Packet> {
  return review(input, through, (host) => {
    const result = host.join(peer)
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  })
}
