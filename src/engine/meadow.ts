import type { Ground } from './adaptive.js'
import { trailField } from './trail.js'
import type { World, Vec3 } from './world.js'
import { hash, noise } from './terrain.js'
import { faceFields, surfaceAt } from './rocks.js'
import { rad, smooth } from './time.js'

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
  const dunes = world.terrain.elevation?.dunes
  const heading = rad(dunes?.heading ?? 0)
  const line = world.terrain.elevation?.trail
  const trail = line && trailField(line)
  const level = world.water?.level ?? -Infinity
  for (const patch of world.meadows ?? []) {
    const face: Vec3 | undefined = terrain.windShadow && patch.windwardThinning ? [0, 0, 0] : undefined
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
      const y = surfaceAt(terrain, x, z, face)
      if (y < level + 0.18) continue
      const dx = surfaceAt(terrain, x + 0.35, z) - surfaceAt(terrain, x - 0.35, z)
      const dz = surfaceAt(terrain, x, z + 0.35) - surfaceAt(terrain, x, z - 0.35)
      const shelter =
        noise(x * 0.14, z * 0.14, salt + 54) * 0.53 + noise(x * 0.61, z * 0.61, salt + 72) * 0.47
      let density =
        smooth(0.23, 0.54, shelter) *
        (1 - smooth(0.24, 0.64, Math.hypot(dx, dz))) *
        (1 - smooth(0.77, 1, radius)) *
        smooth(0.18, 0.91, y - level)
      // A few sheltered islands persist on dry alluvial ground. Restrict
      // existing candidates instead of regenerating positions per camera.
      if (world.terrain.profile === 'desert') {
        const islands =
          0.68 * noise(x * 0.113, z * 0.113, salt + 108) + 0.32 * noise(x * 0.45, z * 0.45, salt + 109)
        density *= smooth(0.494, 0.732, islands)
      }
      if (random(2) >= density) continue
      // Use the actual 70 cm baseline from the four existing queries.
      // The Studio map extent and instantaneous gusts never affect roots.
      if (dunes && patch.windwardThinning) {
        const exposure = (dx * Math.sin(heading) - dz * Math.cos(heading)) / Math.hypot(0.7, dx, dz)
        const sheltered =
          face && terrain.windShadow ? faceFields(terrain, face, x, z).sample(terrain.windShadow) : 0
        if (random(6) < patch.windwardThinning * smooth(0.02, 0.32, exposure) * (1 - 0.8 * sheltered))
          continue
      }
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
