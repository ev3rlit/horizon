import { freeze, sameData } from '../declarations.js'
import { ARENA_SPACE, type Frame, type Joint, type Seat, type Token, type View } from './driver.js'
import type { PoolRow, PoolCommand } from './pool-resident.js'

export type PoolInput = {
  request: number
  slot: number
  token: Token
  seat: Seat
  view: View
}
type Choice = Omit<PoolInput, 'view'> & { action: number }
export type PoolPolicy = {
  space: string
  version: string
  /** Return a tagged action per seat. The input order need not be preserved. */
  select(inputs: readonly PoolInput[]): readonly Choice[] | Promise<readonly Choice[]>
}
type Batch = (commands: readonly PoolCommand[], signal?: AbortSignal) => Promise<PoolRow[]>
type Failure = Extract<PoolRow, { ok: false }>
type Transition = { slot: number; value: Frame; actions: Joint }

let nextRequest = 0
const seats: Seat[] = ['blue', 'red']

function active(frame: Frame) {
  return frame.reason === 'initial' || frame.reason === 'decision'
}

export async function rolloutPolicies(
  batch: Batch,
  slots: readonly number[],
  policies: Record<Seat, PoolPolicy>,
  batchSize: number,
  signal?: AbortSignal,
) {
  slots = [...slots]
  const seatRows = new Map<Seat, PoolInput[]>()
  const groups = new Map<string, { policy: PoolPolicy; rows: PoolInput[] }>()
  for (const seat of seats) {
    const policy = policies[seat]
    if (policy.space !== ARENA_SPACE || !policy.version) throw new Error('simulation.space')
    const group = groups.get(policy.version)
    if (group && group.policy.select !== policy.select) throw new Error('simulation.policy')
    const rows = group?.rows ?? []
    seatRows.set(seat, rows)
    if (!group) groups.set(policy.version, { policy, rows })
  }
  const observations = await batch(
    slots.map((slot) => ({ kind: 'observe', slot })),
    signal,
  )
  const failures = new Map<number, Failure>()
  const ready = new Map<number, { token: Token; actions: Partial<Joint> }>()
  for (const row of observations) {
    if (!row.ok) {
      failures.set(row.slot, row)
      continue
    }
    const { slot, value } = row
    if (!active(value)) continue
    ready.set(slot, { token: value.token, actions: {} })
    for (const seat of seats) {
      const rows = seatRows.get(seat)!
      rows.push({ slot, request: ++nextRequest, seat, token: value.token, view: value.views[seat] })
    }
  }
  let inputs = 0
  for (const { policy, rows } of groups.values()) {
    for (let start = 0; start < rows.length; start += batchSize) {
      const part = rows.slice(start, start + batchSize)
      const expected = new Map(part.map((input) => [input.request, input]))
      try {
        if (signal?.aborted) throw new Error('simulation.cancelled')
        inputs += part.length
        const replies = await policy.select(freeze(part))
        if (replies.length !== part.length) throw new Error('simulation.length')
        for (const { request, slot, token, seat, action } of replies) {
          const input = expected.get(request)
          if (!input || input.slot !== slot || input.seat !== seat || !sameData(input.token, token))
            throw new Error('simulation.stale')
          expected.delete(request)
          if (typeof action === 'number') ready.get(slot)!.actions[seat] = action
        }
      } catch {
        for (const { slot, token } of part) {
          failures.set(slot, {
            slot,
            ok: false,
            error: signal?.aborted ? 'simulation.cancelled' : 'simulation.policy',
            last: token,
          })
        }
      }
    }
  }
  const commands: PoolCommand[] = []
  for (const [slot, { token, actions }] of ready) {
    if (failures.has(slot)) continue
    if (actions.blue === undefined || actions.red === undefined)
      failures.set(slot, { slot, ok: false, error: 'simulation.policy', last: token })
    else commands.push({ kind: 'step', slot, token, actions: { blue: actions.blue, red: actions.red } })
  }
  const completed: Transition[] = [],
    decisions: Transition[] = [],
    terminal: Transition[] = []
  for (const row of await batch(commands, signal)) {
    if (!row.ok) {
      failures.set(row.slot, row)
      continue
    }
    const transition = {
      slot: row.slot,
      value: row.value,
      actions: ready.get(row.slot)!.actions as Joint,
    }
    completed.push(transition)
    if (active(row.value)) decisions.push(transition)
    else terminal.push(transition)
  }
  const failed = slots.filter((slot) => failures.has(slot)).map((slot) => failures.get(slot)!)
  return { completed, decisions, terminal, failed, inputs }
}
