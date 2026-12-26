import type { Place } from '../campaign/types'
import type { HabitatId } from '../habitats'

type Point = { x: number; z: number }
export const centers: Record<HabitatId, Point> = {
  farm: { x: -26, z: -10 },
  grassland: { x: 0, z: -10 },
  snowfield: { x: 26, z: -10 },
  riverside: { x: -26, z: 10 },
  woodland: { x: 0, z: 10 },
  desert: { x: 26, z: 10 },
}
export const regions = Object.keys(centers) as HabitatId[]
export const tile = { x: 13, z: 10 }
export const bounds = { x: tile.x * 3, z: tile.z * 2 }

export function insideTile(p: Point) {
  return Math.abs(p.x) <= tile.x && Math.abs(p.z) <= tile.z
}

export function toWorld(region: HabitatId, local: Point): Point {
  const center = centers[region]
  return { x: center.x + local.x, z: center.z + local.z }
}

// East and south own shared edges. Test the horizontal seam in the same
// local precision the save will use, including fractional final steps.
export function locate(x: number, z: number): Place {
  const column = x < -tile.x ? 0 : x < tile.x ? 1 : 2
  const region = regions[column + (z + tile.z < tile.z ? 0 : 3)]
  const center = centers[region]
  return { region, x: x - center.x, z: z - center.z, facing: 0 }
}

export const ponds = [
  { x1: -38, x2: -31.5, z1: 1.5, z2: 5.5 },
  { x1: -25, x2: -16, z1: 1.5, z2: 5.5 },
]
