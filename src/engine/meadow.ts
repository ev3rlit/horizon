import type { Ground } from './adaptive.js'
import { trailField } from './trail.js'
import type { World, Vec3 } from './world.js'
import { hash, noise } from './terrain.js'
import { surfaceAt } from './rocks.js'
import { smooth } from './time.js'

type Patch = NonNullable<World['meadows']>[number]
export type Tuft = {
  id: string
  family: Patch['family']
  center: Vec3
  height: number
  width: number
  yaw: number
}

// Candidates retain their IDs even when the shore or slope excludes a plant.
// A meadow is a finite authoring region, independent of the current camera.
export function plant(world: World, terrain: Ground) {
  const tufts: Tuft[] = []
  const line = world.terrain.elevation?.trail
  const trail = line && trailField(line)
  const level = world.water?.level ?? -Infinity
  for (const patch of world.meadows ?? []) {
    let salt = world.seed
    for (const c of patch.id) salt = Math.imul(salt ^ c.charCodeAt(0), 16777619)
    for (let i = 0; i < patch.count; i++) {
      const random = (lane: number) => hash(i, lane, salt)
      const az = 2 * Math.PI * random(0)
      const radius = Math.sqrt(random(1))
      const x = patch.center[0] + patch.radius * radius * Math.cos(az)
      const z = patch.center[1] + patch.radius * radius * Math.sin(az)
      if (Math.max(Math.abs(x), Math.abs(z)) > 15999) continue
      if (trail && trail.distance(x, z, trail.width) < trail.width * (0.39 + 0.21 * random(7))) continue
      const y = surfaceAt(terrain, x, z)
      if (y < level + 0.18) continue
      const dx = surfaceAt(terrain, x + 0.35, z) - surfaceAt(terrain, x - 0.35, z)
      const dz = surfaceAt(terrain, x, z + 0.35) - surfaceAt(terrain, x, z - 0.35)
      const shelter =
        noise(x * 0.14, z * 0.14, salt + 54) * 0.53 + noise(x * 0.61, z * 0.61, salt + 72) * 0.47
      const density =
        smooth(0.23, 0.54, shelter) *
        (1 - smooth(0.24, 0.64, Math.hypot(dx, dz))) *
        (1 - smooth(0.77, 1, radius)) *
        smooth(0.18, 0.91, y - level)
      if (random(2) >= density) continue
      const height = patch.height * (0.34 + 0.72 * random(3)) * (0.59 + 0.76 * shelter)
      tufts.push({
        id: patch.id + '/' + i,
        family: patch.family,
        center: [x, y, z],
        height,
        width: height * (0.75 + random(4) * 0.81),
        yaw: random(5) * 2 * Math.PI,
      })
    }
  }
  return tufts
}
