/** Two-phase anchor reservations. Effects exist only on a successful joint commit. @module */
export type Participant = Readonly<{ id: string; generation: number }>
export type Grip = Readonly<{ anchor: string; revision: number; holder: Participant }>
export type Reservation = Readonly<{ before: Grip; recipient: Participant; expires: number }>
function same(a: Participant, b: Participant) {
  return a.id === b.id && a.generation === b.generation
}
function reserve(
  before: Grip,
  recipient: Participant,
  expires: number,
  pending: readonly Reservation[] = [],
): Reservation {
  if (
    !before.anchor ||
    !before.holder.id ||
    !recipient.id ||
    before.holder.id === recipient.id ||
    ![before.revision, before.holder.generation, recipient.generation, expires].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    pending.some((p) => p.before.anchor === before.anchor)
  )
    throw RangeError('interaction.reservation')
  return structuredClone({ before, recipient, expires })
}
function commit(
  current: Grip,
  r: Reservation,
  live: readonly Participant[],
  approved: readonly Participant[],
  at: number,
) {
  const participants = [r.before.holder, r.recipient]
  if (
    current.anchor !== r.before.anchor ||
    current.revision !== r.before.revision ||
    !same(current.holder, r.before.holder) ||
    !(at >= 0 && at <= r.expires) ||
    !participants.every((p) => live.some((a) => same(a, p)) && approved.some((a) => same(a, p)))
  )
    return { grip: current, effects: [] }
  if (!Number.isSafeInteger(current.revision + 1)) throw RangeError('interaction.revision')
  const grip = { anchor: current.anchor, revision: current.revision + 1, holder: { ...r.recipient } }
  return {
    grip,
    effects: [
      {
        kind: 'handoff',
        from: current.holder,
        to: grip.holder,
        anchor: grip.anchor,
        revision: grip.revision,
      },
    ],
  }
}
export const interaction = {
  /** Claim an unoccupied anchor for a pair of distinct participants. */
  reserve,
  /** Transfer ownership exactly once after both live participants approve. */
  commit,
  /** Drop reservations on the cancelled anchor without publishing a transfer. */
  cancel: (pending: readonly Reservation[], anchor: string) =>
    pending.filter((p) => p.before.anchor !== anchor),
}
