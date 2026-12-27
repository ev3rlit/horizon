import { id } from '../identifier.js'
import { EngineFault, issue, type SourcePath } from '../result.js'

// Shared across hosting plans and owner kinds. A stale close must never release
// the reservation of a later generation using the same room name.
const reservations = new Map<string, SourcePath>()
let term = 0

export function reserveRoom(roomId: string, path: SourcePath = ['roomId']) {
  if (!id.safeParse(roomId).success)
    throw new EngineFault(issue('hosting.invalid', { kind: 'rejection', path: ['roomId'] }))
  const existing = reservations.get(roomId)
  if (existing)
    throw new EngineFault(
      issue('hosting.owner', {
        kind: 'rejection',
        path,
        cause: issue('hosting.owner', { path: existing }),
      }),
    )
  const key = [...path]
  reservations.set(roomId, key)
  return {
    ownerTerm: ++term,
    release() {
      if (reservations.get(roomId) === key) reservations.delete(roomId)
    },
  }
}

export type Reservation = ReturnType<typeof reserveRoom>
