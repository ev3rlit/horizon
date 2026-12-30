import type { RenderWorld } from '@everlight/rendering/host'
import { joinCrown } from './temples'

// Two short oval openings between the forelock and the temples. Keep the
// upper half of each authored shaft and its tuft in the same sweep frame.
export function joinHorns(world: RenderWorld) {
  return joinCrown(world, {
    mesh: 'ossicones_honey',
    socket(n, side) {
      const axis = 0.75 * n + side * (n === 64 ? 3.5 : 1.5)
      return {
        mid: Math.round((n * 33) / 64),
        radius: Math.round((n * 4) / 64),
        first: Math.floor(axis + (n * 2.5) / 64),
        last: Math.ceil(axis - (n * 2.5) / 64),
      }
    },
    radius: 0.84,
    tangent: 0.012,
    reach: 0.017,
    end: 0.5,
  })
}
