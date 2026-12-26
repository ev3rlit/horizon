import type { GamePort } from '../domains/execution.js'
import { deny, publicOutcome, type Actions } from '../network/actions.js'
import { EngineFault, ok, type Result } from '../result.js'
import type { CommandRequest } from './commands.js'
import type { linkTiming } from './timing.js'

export type Timing = ReturnType<typeof linkTiming>
type Actor = { seat: string; peer: string; scope: { participantId: string } }
type Receipt = ReturnType<typeof publicOutcome>
type Entry = { player: Actor; request: CommandRequest; finish: (result: Receipt) => void }
export type AppliedInput = {
  seat: string
  id: string
  value?: CommandRequest['value']
  source: 'command' | 'hold' | 'neutral'
  sequence?: number
  rejection?: string
}

export function outcome(result: Result<unknown>, codes: ReadonlySet<string>) {
  if (!result.ok && (result.error.kind !== 'rejection' || result.error.context.committed === true))
    throw new EngineFault(result.error)
  return publicOutcome(result, codes)
}

// Each binding owns its level state. No synthesized game input advances the
// participant's ledger. A replacement never inherits another occupant's value.
export type Held = { until: number; value?: CommandRequest['value']; participantId: string }
export function createBatch(
  timing: Timing,
  actions: Actions,
  seats: ReadonlyMap<string, Actor>,
  held = new Map<string, Held>(),
) {
  return (entries: Entry[], port: GamePort, inputUs: number, step: number, decisionEnd?: number) => {
    const applied: AppliedInput[] = []
    function record(
      player: Actor,
      command: Pick<CommandRequest, 'id' | 'value'>,
      source: AppliedInput['source'],
      result: Receipt,
      entry?: Entry,
    ) {
      applied.push({
        seat: player.seat,
        id: command.id,
        ...(command.value !== undefined && { value: command.value }),
        source,
        ...(entry && { sequence: entry.request.sequence }),
        ...(!result.ok && { rejection: result.error.code }),
      })
      entry?.finish(result)
    }
    const domain = actions.connect?.(port)
    function act(
      player: Actor,
      command: Pick<CommandRequest, 'id' | 'value'>,
      source: AppliedInput['source'],
      entry?: Entry,
    ) {
      const codes = actions.authorize(player.peer, command)
      if (!domain) deny('network.authority')
      const result = outcome(domain.act(command.id, command.value), codes)
      record(player, command, source, result, entry)
    }
    for (const entry of entries)
      if (!timing.channel(entry.request.id)) act(entry.player, entry.request, 'command', entry)
    for (const seat of timing.policy.seats) {
      const player = seats.get(seat)
      for (const [id, level] of timing.levels) {
        const key = seat + ':' + id
        if (!player || !actions.list(player.peer)?.some((action) => action.id === id)) {
          held.delete(key)
          continue
        }
        const input = entries.find((e) => e.player === player && e.request.id === id)
        const last = held.get(key)
        if (input) {
          act(player, input.request, 'command', input)
          held.set(key, {
            until: decisionEnd ?? step + level.holdSteps,
            value: input.request.value,
            participantId: player.scope.participantId,
          })
        } else if (last && last.until >= step && last.participantId === player.scope.participantId) {
          act(player, { id, value: last.value }, 'hold')
        } else {
          held.delete(key)
          act(player, { id, value: level.neutral }, 'neutral')
        }
      }
    }
    for (const group of timing.groups) {
      // Let the domain select the target (including sweeps) against the same
      // unchanged state. No candidate is applied until selection is complete.
      const hits: { event: string; target: string }[] = []
      const pending: { entry: Entry; codes: ReadonlySet<string>; index: number; rejected?: Receipt }[] =
        []
      for (const seat of timing.policy.seats) {
        const entry = entries.find((e) => e.player.seat === seat && group.actions.has(e.request.id))
        if (!entry) continue
        const { player, request } = entry
        const codes = actions.authorize(player.peer, request)
        const index = hits.length
        const select = actions.connect?.({
          read: port.read,
          trySend(event, _value, target) {
            if (typeof target !== 'string') deny('hosting.unsupported')
            hits.push({ event, target })
            return ok([])
          },
        })
        if (!select) deny('network.authority')
        const selected = select.act(request.id, request.value)
        pending.push({
          entry,
          codes,
          index,
          ...(!selected.ok && { rejected: outcome(selected, codes) }),
        })
      }
      const results = hits.length ? group.resolve(port, inputUs, hits) : ok([])
      if (!results.ok) throw new EngineFault(results.error)
      for (const { entry, codes, index, rejected } of pending) {
        const result = rejected ?? outcome(results.value[index], codes)
        record(entry.player, entry.request, 'command', result, entry)
      }
    }
    return applied
  }
}
