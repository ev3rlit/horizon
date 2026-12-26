import { freeze, sameData, walkData } from '../declarations.js'
import { id } from '../identifier.js'
import { deny, publicOutcome, type Actions } from '../network/actions.js'
import { asIssue, attempt, EngineFault, type Result } from '../result.js'
import { bindWorldInputs } from '../worlds/capture.js'
import { createBatch, outcome, type AppliedInput, type Timing } from './batch.js'
import {
  jointControl,
  replaySteps,
  validateTape,
  type Admission,
  type StepControl,
  type InputRecord,
  type StepRecord,
} from './manual.js'
import type { createTime } from './time.js'
import type { WorldHandle, WorldOutput } from '../worlds/instance.js'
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
  lastStep: number
  eligibleOrder: number
  retired: boolean
  disconnect?: () => void
}

type Slot = { participantId: string; sequence: number; eligibleOrder: number }
type Stamp = { step: number; receivedUs: number; receivedOrder: number }
export type TimedBinding = {
  source: 'virtual' | 'realtime' | 'manual'
  type: string
  seed: number
  hz: number
  timing: Timing
  time?: ReturnType<typeof createTime>
  step(): void
  values(): number[]
}
type Exchange = (message: CommandRequest | CommandLookup, stamp?: Stamp) => CommandReply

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
  return {
    connection: Object.freeze(connection),
    dispatch: (message: CommandRequest, stamp: Stamp) =>
      attempt(() => {
        if (!send) deny('hosting.stale')
        return send(message, stamp)
      }),
  }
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
  timed?: TimedBinding,
) {
  // Only the public identity of this volatile run varies across restarts.
  // Neither a session name nor a participant ID grants access to the room.
  const session = 'room-' + globalThis.crypto.randomUUID()
  const participants = new Map<string, Participant>()
  const seats = new Map<string, Participant>()
  let next = 0
  // A deferred delivery can reach the inbox after a later receipt. Give
  // even equal timestamps a stable order at ingress, separate from admission.
  let ingress = 0
  function stampInput(time: NonNullable<TimedBinding['time']>): Stamp {
    return { ...time.stamp(address.roomId), receivedOrder: ++ingress }
  }
  let halted = false
  let draining = false
  const admissions: Admission[] = []
  const steps: StepRecord[] = []
  const reserved = new Map<number, { channels: Set<string>; order: number }>()
  let applied: AppliedInput[] = []
  let throughOrder = 0
  let replaying = false
  let restoring = false
  let replayEnd: number | undefined
  const scheduled = new WeakMap<
    CommandConnection,
    (request: CommandRequest, stamp: Stamp) => Result<CommandReply>
  >()
  const resolve = timed && createBatch(timed.timing, actions, seats)
  const candidates: Array<{
    player: Participant
    sequence: number
    finish?: (point: CommandFinal['point']) => CommandFinal
  }> = []
  function select({ participantId, sequence }: Slot, inputUs: number) {
    const player = participants.get(participantId)
    if (!player) return
    const {
      request,
      outcome: { step },
    } = player.ledger.pending(sequence)
    const candidate: (typeof candidates)[number] = { player, sequence }
    candidates.push(candidate)
    if (player.retired || seats.get(player.seat) !== player) {
      candidate.finish = (point) => ({
        kind: 'final',
        step,
        point,
        status: 'cancelled',
        code: 'hosting.cancelled',
      })
      return
    }
    return {
      player,
      request,
      finish(result: ReturnType<typeof publicOutcome>) {
        candidate.finish = (point) => {
          const common = { kind: 'final' as const, step, inputUs, point }
          return result.ok
            ? { ...common, status: 'applied' }
            : { ...common, status: 'rejected', code: result.error.code }
        }
      },
    }
  }
  const hooks = {
    commit(point: CommandFinal['point'], outputs: readonly WorldOutput[]) {
      const finals = candidates.map(({ player, sequence, finish }) => {
        if (!finish) deny('hosting.unavailable')
        const result = finish(point)
        player.ledger.finish(sequence, result)
        return { seat: player.seat, sequence, result }
      })
      if (timed) {
        // Future reservations can be in this inbox while an older paid interval
        // is catching up. Only advance the receipt boundary for the due step.
        throughOrder = Math.max(throughOrder, reserved.get(point.steps)?.order ?? 0)
        const decisionEnd = replayEnd ?? joint.boundary()
        steps.push(
          freeze({
            ...point,
            inputUs: position().positionUs,
            throughOrder,
            admissions: admissions.splice(0),
            ...(decisionEnd !== undefined && { decisionEnd }),
            applied,
            finals,
            outputs: outputs.map((m) => m.output),
            values: timed.values(),
          }),
        )
        reserved.delete(point.steps)
      }
      candidates.length = 0
    },
    fail() {
      halted = true
      candidates.length = 0
      for (const player of participants.values()) player.ledger.halt()
    },
  }
  const binding = bindWorldInputs<T, Slot>(
    live,
    handle,
    timed && resolve
      ? {
          ...hooks,
          source: timed.source,
          batch(slots, port, inputUs, step) {
            const ordered =
              slots.length < 2 ? slots : slots.toSorted((a, b) => a.eligibleOrder - b.eligibleOrder)
            const entries = ordered.flatMap((slot) => select(slot, inputUs) ?? [])
            applied = resolve(entries, port, inputUs, step, replayEnd ?? joint.boundary())
          },
        }
      : {
          ...hooks,
          consume(slot, port, inputUs) {
            const entry = select(slot, inputUs)
            if (!entry) return
            const { player, request } = entry
            const codes = actions.authorize(player.peer, request)
            const domain = actions.connect?.(port)
            if (!domain) deny('network.authority')
            entry.finish(outcome(domain.act(request.id, request.value), codes))
          },
        },
  )

  function position() {
    const last = steps.at(-1)
    return { steps: last?.steps ?? 0, positionUs: last?.positionUs ?? 0 }
  }
  function current() {
    timed?.time?.assertIdle()
    return gate(binding.check)
  }

  function keys(player: Participant, request: CommandRequest) {
    const slot = timed?.timing.channel(request.id)
    if (!slot) return []
    return [player.seat + ':' + slot, ...(slot.startsWith('group:') ? ['action:' + request.id] : [])]
  }
  function submit(player: Participant, request: CommandRequest, stamp?: Stamp) {
    const { ledger, scope } = player
    const now = current()
    if (halted) deny('hosting.halted')
    // Duplicates must not depend on a later clock, pause or full queue.
    const previous = ledger.lookup(request)
    if (previous.kind === 'expired') deny('network.expired')
    if (previous.kind !== 'notAccepted') return previous
    const receipt = stamp ?? (timed?.time ? stampInput(timed.time) : undefined)
    const step = receipt?.step ?? now.step
    const slots = keys(player, request)
    return ledger.submit(
      request,
      step,
      () => {
        actions.authorize(player.peer, request)
        if (timed) {
          timed.time?.check(address.roomId, step)
          if (step < now.step || step < player.lastStep) deny('hosting.lateInput')
          if (slots.some((key) => reserved.get(step)?.channels.has(key))) deny('hosting.conflict')
        }
      },
      () => {
        // A later sequence cannot overtake its prerequisite. A stable tie
        // preserves the participant's sequence while other seats keep their turn.
        const eligibleOrder = Math.max(player.eligibleOrder, receipt?.receivedOrder ?? 0)
        const result = gate(() =>
          binding.enqueue(
            { participantId: scope.participantId, sequence: request.sequence, eligibleOrder },
            step,
          ),
        )
        if (timed) {
          const set = reserved.get(step)?.channels ?? new Set<string>()
          for (const key of slots) set.add(key)
          reserved.set(step, { channels: set, order: result.order })
          player.lastStep = step
          player.eligibleOrder = eligibleOrder
          admissions.push({
            kind: 'submit',
            request,
            step,
            order: result.order,
            ...(receipt &&
              receipt.receivedOrder !== result.order && { receivedOrder: receipt.receivedOrder }),
            receivedUs: receipt?.receivedUs ?? position().positionUs,
          })
        }
        return result
      },
    )
  }
  const joint = jointControl({
    check() {
      current()
      if (halted) deny('hosting.halted')
      if (timed?.source !== 'manual' || replaying) deny('hosting.driver')
    },
    position,
    span: timed?.timing.policy.decisionSteps ?? 1,
    step: () => timed!.step(),
    reserve(input) {
      if (!timed) deny('hosting.driver')
      const { remaining } = current()
      const occupied = new Set<string>()
      const channels = new Set<string>()
      const pending: { player: Participant; command: CommandRequest }[] = []
      for (const row of input.rows) {
        const player = participants.get(row.participantId)
        if (!player || player.retired) deny('hosting.authority')
        if (occupied.has(player.seat)) deny('hosting.conflict')
        occupied.add(player.seat)
        const { acceptedThrough, finalizedThrough } = player.ledger.inspect()
        if (acceptedThrough - finalizedThrough + row.actions.length > history) deny('hosting.capacity')
        for (const [i, command] of row.actions.entries()) {
          if (!sameData(command.scope, player.scope) || command.epoch !== player.epoch)
            deny('hosting.stale')
          if (command.sequence !== acceptedThrough + i + 1) deny('network.order')
          actions.authorize(player.peer, command)
          for (const key of keys(player, command)) {
            if (channels.has(key)) deny('hosting.conflict')
            channels.add(key)
          }
          pending.push({ player, command })
        }
      }
      if (pending.length > remaining) deny('hosting.capacity')
      if (occupied.size !== timed.timing.policy.seats.length) return false
      // No callbacks or progress between the last check and the last append.
      for (const { player, command } of pending) submit(player, command)
      return true
    },
  })
  function checkRoster() {
    current()
    if (joint.pending()) deny('hosting.busy')
    if (replaying && !restoring) deny('hosting.driver')
  }

  function open(player: Participant) {
    const { scope, ledger } = player
    player.disconnect?.()
    const epoch = ++player.epoch
    const { connection, dispatch } = connect(scope, epoch, (message, stamp) => {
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
      current()
      if (message.kind === 'submit' && player.retired) deny('hosting.authority')
      if (message.kind === 'submit' && timed?.source === 'manual') deny('hosting.driver')
      const outcome = message.kind === 'lookup' ? ledger.lookup(request) : submit(player, request, stamp)
      return freeze({
        version: 2 as const,
        scope,
        epoch,
        sequence: request.sequence,
        requestEpoch: request.epoch,
        ...outcome,
      })
    })
    if (timed?.time) scheduled.set(connection, dispatch)
    player.disconnect = connection.close
    return connection
  }

  function retire(seat: string) {
    const player = seats.get(seat)
    if (player) {
      if (timed) admissions.push({ kind: 'leave', seat })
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
        checkRoster()
        if (timed && !timed.timing.policy.seats.includes(seat)) deny('hosting.authority')
        if (!id.safeParse(seat).success || !id.safeParse(peer).success) deny('hosting.authority')
        retire(seat)
        const participantId = session + '-' + ++next
        const scope = Object.freeze({ ...address, session, participantId })
        const player: Participant = {
          scope,
          seat,
          peer,
          epoch: 0,
          lastStep: 0,
          eligibleOrder: 0,
          retired: false,
          ledger: new CommandLedger(history),
        }
        if (timed) admissions.push({ kind: 'join', seat, peer, participantId })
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
        if (timed) admissions.push({ kind: 'forget', participantId })
        participants.delete(participantId)
      }),
    drain: () =>
      attempt(() => {
        current()
        checkRoster()
        draining = true
        for (const seat of seats.keys()) retire(seat)
      }),
  }

  function record(): InputRecord {
    if (!timed) deny('hosting.driver')
    current()
    const pendingDecision = joint.pending()
    return freeze({
      version: 1 as const,
      ...address,
      session,
      type: timed.type,
      seed: timed.seed,
      steps: steps.slice(),
      pending: admissions.slice(),
      ...(pendingDecision && { pendingDecision }),
      halted,
    })
  }
  function take<R>(result: Result<R>): R {
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }
  const control: StepControl = {
    receive: (connection, input) =>
      attempt(() => {
        current()
        const dispatch = scheduled.get(connection)
        if (!dispatch) deny('hosting.authority')
        const message = readCommand(input)
        if (message.kind !== 'submit') deny('schema.invalid')
        if (!timed?.time) deny('hosting.driver')
        if (
          connection.scope.participantId === message.scope.participantId &&
          (participants.get(connection.scope.participantId)?.ledger.inspect().acceptedThrough ?? 0) >=
            message.sequence
        )
          return () => connection.exchange(message)
        const stamp = stampInput(timed.time)
        return () => dispatch(message, stamp)
      }),
    decide: joint.decide,
    resume: joint.resume,
    record: () => attempt(record),
    replay: (input) =>
      attempt(() => {
        current()
        if (timed?.source !== 'manual' || replaying || next || steps.length || draining)
          deny('hosting.driver')
        // Apply the existing plain-data limits to each step, so the size of
        // unrelated earlier steps does not shorten a valid recording.
        walkData(input, { table: (path) => path.length === 1 && path[0] === 'steps' })
        if (input.version !== 1 || input.seed !== timed.seed || !Array.isArray(input.steps))
          deny('hosting.invalid')
        validateTape(input, timed.hz, timed.timing.policy.decisionSteps)
        replaying = true
        restoring = true
        try {
          replaySteps(structuredClone(input), {
            join: (seat, peer) => take(commands.join(seat, peer)).scope.participantId,
            leave: retire,
            forget: (id) => {
              take(commands.forget(id))
            },
            submit(entry, id) {
              const player = participants.get(id)
              if (!player || player.retired) deny('hosting.authority')
              const original = readCommand(entry.request)
              if (original.kind !== 'submit') deny('schema.invalid')
              const request = freeze({ ...original, scope: player.scope, epoch: player.epoch })
              submit(player, request, {
                step: entry.step,
                receivedUs: entry.receivedUs,
                receivedOrder: entry.receivedOrder ?? entry.order,
              })
            },
            step(end) {
              replayEnd = end
              timed!.step()
              return steps.at(-1)!
            },
          })
        } finally {
          restoring = false
        }
        return record()
      }),
  }

  return {
    ...(timed && { control: Object.freeze(control) }),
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
      checkRoster()
      retire(seat)
    },
    end() {
      for (const player of participants.values()) player.disconnect?.()
      seats.clear()
      participants.clear()
      timed = undefined
      steps.length = 0
      reserved.clear()
      admissions.length = 0
      candidates.length = 0
    },
  }
}
