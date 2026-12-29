import type { Wing } from './geometry'
import type { Workspace } from './session'
import { restoreDesk, selectTools, type Desk, type Feedback, type Frame, type Slot } from './workspace'

/** One ordered delivery per receiving store, including a store exposed by several panels. */
export function notifySelection<T extends string>(
  spec: Desk,
  source: Slot,
  event: T,
  receivers: Partial<Record<Slot, (next: T) => void>>,
  shared: readonly Slot[] = [],
) {
  const updates = selectTools(restoreDesk(spec).spec, source, event, shared)
  const pending = new Set<(next: T) => void>()
  for (const slot of updates.keys()) {
    const deliver = receivers[slot]
    if (deliver) pending.add(deliver)
  }
  for (const deliver of pending) deliver(event)
}

/** Preserve the observed frame, original camera matrices and gesture even if the producer reuses arrays. */
export function pinEvidence<T extends Feedback>(note: T): T {
  const freeze = (part: unknown) => {
    if (part && typeof part === 'object' && !Object.isFrozen(part)) {
      Object.freeze(part)
      for (const value of Object.values(part)) freeze(value)
    }
  }
  const saved = structuredClone(note)
  freeze(saved)
  return saved
}

type Request = { revision: number; wing: Wing; birth: string }

/** Arm one passage command for the newly committed geometry. The surface supplies confirmed receipts.
 * Picks and gestures always require the actual receipt they were made on. They cannot be retargeted. */
export function openFrameInput(
  session: Pick<Workspace, 'doc' | 'push'>,
  host: string,
  view: string,
  birth: (wing: Wing) => string | undefined = (wing) => (wing === 'east' ? 'e1' : 'w1'),
) {
  let current: Frame | undefined
  let waiting: Request | undefined
  let device = 0,
    serial = 0
  const revision = () => session.doc.read().revision
  const accepts = (frame: Frame) => frame === current && frame.revision === revision()
  const consume = (request: Request) => {
    if (request.revision !== revision() || request.birth !== birth(request.wing)) return 'rejected'
    session.push(request.wing)
    return 'consumed'
  }
  return {
    accepts,
    get pending() {
      return !!waiting
    },
    /** A screen-bound request can only target the exact visible frame. A button can name the new revision. */
    push(wing: Wing, frame?: Frame) {
      if (!current || waiting || (frame && !accepts(frame))) return 'rejected'
      const target = birth(wing)
      if (!target) return 'rejected'
      const request = { wing, revision: revision(), birth: target }
      if (accepts(current)) return consume(request)
      waiting = request
      return 'queued'
    },
    confirm(frame: Frame) {
      if (
        frame.host !== host ||
        frame.view !== view ||
        frame.branch !== 'A' ||
        frame.owner !== 1 ||
        frame.revision !== revision() ||
        frame.device < device ||
        (frame.device === device && frame.serial <= serial)
      )
        return 'rejected'
      const replaced = device !== frame.device
      device = frame.device
      serial = frame.serial
      current = frame
      const pending = waiting
      waiting = undefined
      if (!pending) return 'confirmed'
      return replaced ? 'rejected' : consume(pending)
    },
    /** On view loss, invalidate all input associated with the old display generation. */
    reset() {
      current = undefined
      const discarded = !!waiting
      waiting = undefined
      device++
      serial = 0
      return discarded
    },
  }
}
