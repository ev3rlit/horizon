import { freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { deny, publicOutcome, type Actions } from '../network/actions.js'
import { asIssue, attempt, EngineFault, type Result } from '../result.js'
import { bindWorldInputs } from '../worlds/capture.js'
import type { WorldHandle } from '../worlds/instance.js'
import type { WorldRuntime } from '../worlds/runtime.js'
import {
  readCommand,
  type CommandConnection,
  type CommandFinal,
  type CommandHost,
  type CommandLookup,
  type CommandReply,
  type CommandRequest,
  type CommandScope,
} from './commands.js'
import { CommandLedger } from './ledger.js'

type Participant = {
  scope: CommandScope
  ledger: CommandLedger
  seat: string
  peer: string
  epoch: number
  retired: boolean
  disconnect?: () => void
}

type Slot = { participantId: string; sequence: number }
type Exchange = (message: CommandRequest | CommandLookup) => CommandReply

// A retained stale connection must release the ledger and host along with its writer.
function connect(scope: CommandScope, epoch: number, exchange: Exchange) {
  let send: Exchange | undefined = exchange
  const connection: CommandConnection = {
    scope,
    epoch,
    exchange: (input) =>
      attempt(() => {
        const message = readCommand(input)
        if (!send) deny('hosting.stale')
        return send(message)
      }),
    close() {
      send = undefined
    },
  }
  return Object.freeze(connection)
}

// Map only known runtime gate errors. Internal cause paths and handles stay on the host.
function gate<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    switch (asIssue(error).code) {
      case 'world.busy':
        return deny('hosting.busy')
      case 'world.capacity':
        return deny('hosting.capacity')
      case 'world.unsupported':
        return deny('hosting.unsupported')
      case 'world.closed':
      case 'world.stale':
        return deny('hosting.stale')
      default:
        return deny('hosting.unavailable')
    }
  }
}

export function commandRoom<T>(
  live: WorldRuntime<T>,
  handle: WorldHandle,
  address: Pick<CommandScope, 'roomId' | 'ownerTerm' | 'generation'>,
  actions: Actions,
  history: number,
  revokeView: (seat: string) => void,
) {
  // Only the public identity of this volatile run varies across restarts.
  // Neither a session name nor a participant ID grants access to the room.
  const session = 'room-' + globalThis.crypto.randomUUID()
  const participants = new Map<string, Participant>()
  const seats = new Map<string, Participant>()
  let next = 0
  let halted = false
  let draining = false
  const candidates: Array<{
    ledger: CommandLedger
    sequence: number
    finish: (point: CommandFinal['point']) => CommandFinal
  }> = []
  const binding = bindWorldInputs<T, Slot>(live, handle, {
    consume({ participantId, sequence }, port, inputUs) {
      // A forgotten occupant still consumes the FIFO slot. IDs are never reused,
      // so even an undrained inbox need not keep the occupant or ledger alive.
      const player = participants.get(participantId)
      if (!player) return
      const { ledger } = player
      const {
        request,
        outcome: { step },
      } = ledger.pending(sequence)
      if (player.retired || seats.get(player.seat) !== player) {
        candidates.push({
          ledger,
          sequence,
          finish: (point) => ({
            kind: 'final',
            step,
            point,
            status: 'cancelled',
            code: 'hosting.cancelled',
          }),
        })
        return
      }
      // The linked grant is immutable. Check it again at the actual FIFO slot,
      // then let the domain resolve defaults and contacts against live state.
      const codes = actions.authorize(player.peer, request)
      const domain = actions.connect?.(port)
      if (!domain) deny('network.authority')
      const result = domain.act(request.id, request.value)
      if (!result.ok && (result.error.kind !== 'rejection' || result.error.context.committed === true))
        throw new EngineFault(result.error)
      const outcome = publicOutcome(result, codes)
      candidates.push({
        ledger,
        sequence,
        finish: (point) => {
          const common = { kind: 'final' as const, step, inputUs, point }
          return outcome.ok
            ? { ...common, status: 'applied' }
            : { ...common, status: 'rejected', code: outcome.error.code }
        },
      })
    },
    commit(point) {
      for (const { ledger, sequence, finish } of candidates) ledger.finish(sequence, finish(point))
      candidates.length = 0
    },
    fail() {
      halted = true
      candidates.length = 0
      for (const player of participants.values()) player.ledger.halt()
    },
  })

  function current() {
    return gate(binding.check)
  }

  function open(player: Participant) {
    const { scope, ledger } = player
    player.disconnect?.()
    const epoch = ++player.epoch
    const connection = connect(scope, epoch, (message) => {
      const request = message.kind === 'submit' ? message : message.request
      if (
        message.scope.participantId !== scope.participantId ||
        request.scope.participantId !== scope.participantId
      )
        deny('hosting.authority')
      // Submit is its own original. Only a lookup carries a second address.
      if (
        message.epoch !== epoch ||
        !sameData(scope, message.scope) ||
        (message.kind === 'lookup' && !sameData(scope, request.scope))
      )
        deny('hosting.stale')
      const { step } = current()
      if (message.kind === 'submit' && player.retired) deny('hosting.authority')
      const outcome =
        message.kind === 'lookup'
          ? ledger.lookup(request)
          : ledger.submit(
              request,
              step,
              () => actions.authorize(player.peer, request),
              () =>
                gate(() =>
                  binding.enqueue({ participantId: scope.participantId, sequence: request.sequence }),
                ),
            )
      return freeze({
        version: 2 as const,
        scope,
        epoch,
        sequence: request.sequence,
        requestEpoch: request.epoch,
        ...outcome,
      })
    })
    player.disconnect = connection.close
    return connection
  }

  function retire(seat: string) {
    const player = seats.get(seat)
    if (player) {
      player.retired = true
      player.disconnect?.()
      seats.delete(seat)
    }
    revokeView(seat)
  }

  function authorize(participantId: string, retired: boolean): Result<CommandConnection> {
    return attempt(() => {
      current()
      const player = participants.get(participantId)
      if (!player || player.retired !== retired) deny('hosting.authority')
      if (!retired) revokeView(player.seat)
      return open(player)
    })
  }

  const commands: CommandHost = {
    inspect: (participantId) =>
      attempt(() => {
        current()
        const player = participants.get(participantId)
        if (!player) deny('hosting.authority')
        return player.ledger.inspect()
      }),
    join: (seat, peer) =>
      attempt(() => {
        current()
        if (halted) deny('hosting.halted')
        if (draining) deny('hosting.closed')
        if (!id.safeParse(seat).success || !id.safeParse(peer).success) deny('hosting.authority')
        retire(seat)
        const participantId = session + '-' + ++next
        const scope = Object.freeze({ ...address, session, participantId })
        const player: Participant = {
          scope,
          seat,
          peer,
          epoch: 0,
          retired: false,
          ledger: new CommandLedger(history),
        }
        seats.set(seat, player)
        participants.set(participantId, player)
        return open(player)
      }),
    reconnect: (participantId) => authorize(participantId, false),
    history: (participantId) => authorize(participantId, true),
    forget: (participantId) =>
      attempt(() => {
        current()
        const player = participants.get(participantId)
        if (!player?.retired) deny('hosting.authority')
        player.disconnect?.()
        participants.delete(participantId)
      }),
    drain: () =>
      attempt(() => {
        current()
        draining = true
        for (const seat of seats.keys()) retire(seat)
      }),
  }

  return {
    commands: Object.freeze(commands),
    authorizeView(seat: string, peer: string) {
      // audience.watch withdraws the previous view before binding its replacement.
      // Reject re-entry before touching any slot, even a spectator-only one.
      return attempt(() => {
        current()
        if (halted) deny('hosting.unavailable')
        const player = seats.get(seat)
        if (player && player.peer !== peer) deny('hosting.authority')
      })
    },
    revoke(seat: string) {
      current()
      retire(seat)
    },
    end() {
      for (const player of participants.values()) player.disconnect?.()
      seats.clear()
      participants.clear()
      candidates.length = 0
    },
  }
}
