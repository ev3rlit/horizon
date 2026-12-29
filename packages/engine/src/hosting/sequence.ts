/** Contiguous acceptance and bounded replay shared by room commands and live owners. */
export class SequenceWindow<T> {
  protected readonly entries = new Map<number, T>()
  protected accepted = 0
  protected finalized = 0
  constructor(protected readonly history: number) {}
  get next() {
    return this.accepted + 1
  }
  get full() {
    return this.accepted - this.finalized >= this.history
  }
  lookupSequence(sequence: number) {
    if (sequence > this.accepted) return 'notAccepted'
    if (sequence <= this.finalized - this.history) return 'expired'
    return this.entries.get(sequence) ?? 'unknown'
  }
  append(sequence: number, entry: T) {
    if (sequence !== this.next || this.full) throw Error('Invalid command sequence')
    this.entries.set(sequence, entry)
    this.accepted = sequence
  }
  complete(sequence: number) {
    if (this.finalized + 1 !== sequence || !this.entries.has(sequence))
      throw Error('Invalid completion order')
    this.finalized = sequence
    const oldest = sequence - this.history
    const expired = this.entries.get(oldest)
    this.entries.delete(oldest)
    return expired
  }
}
