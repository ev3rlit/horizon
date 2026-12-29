import { SequenceWindow } from './sequence.js'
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
export class CommandLedger extends SequenceWindow<Entry> {
  private halted = false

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
    const entry = this.lookupSequence(sequence)
    if (entry === 'notAccepted') return notAccepted
    if (entry === 'expired') return expired
    if (entry === 'unknown') return unknown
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
    if (request.sequence !== this.next) deny('network.order')
    validate()
    if (this.full) deny('hosting.capacity')

    // The synchronous world enqueue may still reject. It cannot execute an
    // input or notify observers, so only a successful append consumes a number.
    const outcome = Object.freeze({ kind: 'accepted', step })
    const { order } = enqueue()
    this.append(request.sequence, { request, order, outcome })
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
    // Only completed entries age out. Pending inputs keep their original slots.
    this.complete(sequence)
  }

  halt(): void {
    this.halted = true
  }
}
