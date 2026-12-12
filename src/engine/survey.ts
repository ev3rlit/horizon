import { surfaceAt } from './rocks.js'
import { cameraAt } from './time.js'
import { fps, frameIndex } from './shot.js'
import type { Ground } from './adaptive.js'
import type { World } from './world.js'

type Issue = { firstFrame: number; count: number }
type LowPoint = { frame: number; meters: number; surface: 'terrain' | 'water' }

// An authoring check for exactly the positions visited by the 24 Hz path.
// This deliberately doesn't attempt continuous sweeps or model collisions.
export function surveyCamera(world: World, terrain: Ground) {
  const { positions } = terrain
  const end = world.camera.at(-1)!.at
  const frames = frameIndex(end) + 1
  let minimum: LowPoint | null = null
  let outside: Issue | null = null
  let submerged: Issue | null = null
  let noDirection: Issue | null = null
  const record = (issue: Issue | null, i: number) => {
    const result = issue ?? { firstFrame: i, count: 0 }
    result.count++
    return result
  }
  for (let i = 0; i < frames; i++) {
    const {
      eye: [x, y, z],
      target,
    } = cameraAt(world.camera, Math.min(i / fps, end))
    if (Math.hypot(x - target[0], y - target[1], z - target[2]) < 0.01)
      noDirection = record(noDirection, i)
    if (
      terrain.branches
        ? Math.max(Math.abs(x), Math.abs(z)) > 16000
        : x < positions[0] ||
          x > positions[positions.length - 3] ||
          z < positions[2] ||
          z > positions[positions.length - 1]
    ) {
      outside = record(outside, i)
      continue
    }
    const ground = surfaceAt(terrain, x, z)
    const water = world.water?.level ?? -Infinity
    const meters = y - Math.max(ground, water)
    if (meters <= 0) submerged = record(submerged, i)
    if (!minimum || meters < minimum.meters)
      minimum = { frame: i, meters, surface: water > ground ? 'water' : 'terrain' }
  }
  return { frames, minimum, outside, submerged, noDirection }
}
