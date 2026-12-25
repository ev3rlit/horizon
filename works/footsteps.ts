import {
  above,
  emit,
  event,
  guard,
  matching,
  payload,
  ref,
  system,
  when,
} from '../src/engine/composition/dsl'
import type { Effect } from '../src/engine/composition/schema'

// Both scenes expose a load and a scalar contact input (0 = rigid/no snow).
// Only the adapters know how to stamp a tiled field or a packed WebGL deck.
export function footsteps(...responses: Effect[]) {
  return system(
    'Footsteps',
    matching('load'),
    when(event('step'), guard(above(payload(), 0), emit('imprint', ref('load'))), responses),
  )
}
