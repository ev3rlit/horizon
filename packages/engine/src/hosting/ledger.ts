import { freeze, sameData } from '../declarations.js'
import { deny } from '../network/actions.js'
import { EngineFault, issue } from '../result.js'
import type { CommandFinal, CommandOutcome, CommandRequest } from './commands.js'

export type Entry = {
  request: CommandRequest
  order: number
  outcome: Extract<CommandOutcome, { kind: 'accepted' | 'final' }>
}

const notAccepted = Object.freeze({ kind: 'notAccepted' })
const expired = Object.freeze({ kind: 'expired' })
const unknown = Object.freeze({ kind: 'unknown' })

/** One participant's contiguous history across connection changes.
 * The host authenticates the scope and passes detached, immutable requests. */
export class CommandLedger {
  private readonly entries = new Map<number, Entry>()
  private accepted = 0
  private finalized = 0
  private halted = false

  constructor(private readonly history: number) {}

  // The durable decoder checks continuity and the owner of every original
  // before handing detached entries to this private per-candidate ledger.
  static restore(history: number, data: { accepted: number; finalized: number; entries: Entry[] }) {
    const ledger = new CommandLedger(history)
    ledger.accepted = data.accepted
    ledger.finalized = data.finalized
    for (const entry of data.entries) ledger.entries.set(entry.request.sequence, entry)
    return ledger
  }
  save() {
    return { accepted: this.accepted, finalized: this.finalized, entries: [...this.entries.values()] }
  }

  inspect() {
    return freeze({
      acceptedThrough: this.accepted,
      finalizedThrough: this.finalized,
      halted: this.halted,
      retained: Array.from(this.entries, ([sequence, entry]) => ({
        sequence,
        step: entry.outcome.step,
        order: entry.order,
      })),
    })
  }

  lookup(request: CommandRequest): CommandOutcome {
    const { sequence } = request
    if (sequence > this.accepted) return notAccepted
    if (sequence <= this.finalized - this.history) return expired
    const entry = this.entries.get(sequence)
    if (!entry) return unknown
    if (!sameData(entry.request, request)) deny('network.conflict')
    return this.halted && entry.outcome.kind === 'accepted' ? unknown : entry.outcome
  }

  submit(
    request: CommandRequest,
    step: number,
    validate: () => void,
    enqueue: () => { order: number },
  ): CommandOutcome {
    if (this.halted) deny('hosting.halted')
    const previous = this.lookup(request)
    if (previous.kind === 'expired') deny('network.expired')
    if (previous.kind !== 'notAccepted') return previous
    if (request.sequence !== this.accepted + 1) deny('network.order')
    validate()
    if (this.accepted - this.finalized >= this.history) deny('hosting.capacity')

    // The synchronous world enqueue may still reject. It cannot execute an
    // input or notify observers, so only a successful append consumes a number.
    const outcome = Object.freeze({ kind: 'accepted', step })
    const { order } = enqueue()
    this.entries.set(request.sequence, { request, order, outcome })
    this.accepted = request.sequence
    return outcome
  }

  /** Resolve an inbox slot against the sole copy of the validated request. */
  pending(sequence: number): Readonly<Entry> {
    const entry = this.entries.get(sequence)
    if (this.halted || entry?.outcome.kind !== 'accepted')
      throw new EngineFault(issue('hosting.commandOrder', { kind: 'invariant' }))
    return entry
  }

  /** Called in inbox order after the whole step has succeeded. */
  finish(sequence: number, outcome: CommandFinal): void {
    const entry = this.entries.get(sequence)
    if (
      this.halted ||
      sequence !== this.finalized + 1 ||
      entry?.outcome.kind !== 'accepted' ||
      entry.outcome.step !== outcome.step ||
      outcome.point.steps !== outcome.step
    )
      throw new EngineFault(issue('hosting.commandOrder', { kind: 'invariant' }))
    entry.outcome = freeze(outcome)
    this.finalized = sequence
    // Only completed entries age out. Pending inputs keep their original slots.
    this.entries.delete(sequence - this.history)
  }

  halt(): void {
    this.halted = true
  }
}
