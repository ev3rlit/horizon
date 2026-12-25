import type { TerrainSurface } from './adaptive.js'
import { hash, noise } from './terrain.js'
import { smooth } from './time.js'
import { bedSampler } from './turf.js'
import type { GrassSite } from './sward.js'
import type { Vec3, World } from './world.js'

// The same scalar drives the floor seen between trunks and the probability
// of an actual tree. Break the timberline in wind-exposed rock and leave
// avalanche chutes open, even below an otherwise densely wooded slope.
export function treeHabitat(
  world: World,
  surface: TerrainSurface,
  normals: ArrayLike<number>,
  debris?: Float32Array,
) {
  const { seed } = world
  const { positions: p, runoff, shelter } = surface
  const forest = world.terrain.elevation!.alpine!.woodland!
  const level = world.water?.level ?? -50000
  const scores = new Float32Array(p.length / 3)
  for (let i = 0; i < scores.length; i++) {
    const x = p[3 * i],
      y = p[3 * i + 1],
      z = p[3 * i + 2]
    const up = normals[3 * i + 1]
    if (up < 0.57 || y < level || y > forest.timberline + 125) continue
    const ridge = noise((x + z * 0.37) / 258, (z - x * 0.37) / 414, seed + 301)
    const stand = noise(x / 87 + ridge, z / 105, seed + 302)
    const patch = noise(x / 26, z / 36 + stand, seed + 303)
    const drainage = runoff?.[i] ?? 0
    const limit = forest.timberline + 162 * (ridge - 0.5) + 84 * (stand - 0.5)
    const fit =
      smooth(0.57, 0.794, up) *
      smooth(0.7, 8.6, y - level) *
      (1 - smooth(limit - 184, limit, y)) *
      (1 - smooth(0.38, 0.85, drainage))
    const growth = 0.49 * ridge + 0.34 * stand + 0.17 * patch + 0.11 * (shelter?.[i] ?? 0)
    let cover = smooth(0.338, 0.539, growth) * fit
    for (const { center, radius } of forest.glades ?? [])
      cover *= smooth(
        0.73,
        1.32,
        Math.hypot(x - center[0], z - center[1]) / radius + 0.33 * (stand - 0.5),
      )
    scores[i] = debris ? cover * (1 - smooth(0.12, 0.62, debris[i])) : cover
  }
  return scores
}

export type Conifer = {
  center: Vec3
  height: number
  radius: number
  yaw: number
  tone: number
  detail: number
}

// Use the authored survey centre for resolution, never the moving eye.
// Each stratum has its own jittered grid with an independent seed. Beyond
// individual silhouettes the footprint spans several neighbouring crowns.
export function conifers(site: GrassSite, focus: [number, number]) {
  const trees: Conifer[] = []
  const sample = bedSampler(site)
  const [cx, cz] = focus
  for (const [near, far, pitch] of [
    [0, 840, 6.3],
    [840, 2360, 10.2],
    [2360, 4750, 15.7],
  ]) {
    const seed = site.seed + 1997 + near
    for (let j = Math.floor((cz - far) / pitch); j <= (cz + far) / pitch; j++)
      for (let i = Math.floor((cx - far) / pitch); i <= (cx + far) / pitch; i++) {
        const rng = (n: number) => hash(i, j, seed + n)
        const x = (i + 0.058 + 0.884 * rng(0)) * pitch,
          z = (j + 0.058 + 0.884 * rng(1)) * pitch
        if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
        const d = Math.hypot(x - cx, z - cz)
        if (d < near || d >= far) continue
        const { height: y, habitat: fit, dx, dz } = sample(x, z)
        if (
          y < site.level + 0.74 ||
          dx * dx + dz * dz > 1.79 ||
          rng(2) >= fit * (1 - smooth(3800, 4750, d))
        )
          continue
        const age = rng(3) * 0.59 + fit * 0.41
        const height = (3.8 + 17.4 * age ** 1.55) * (1 + 0.2 * smooth(650, 2750, d))
        const radius = height * (0.111 + 0.101 * rng(4)) * (1 + 0.37 * smooth(530, 2880, d))
        const tone = rng(6) * 0.58 + noise(x / 61, z / 86, seed + 7) * 0.42
        const detail = d < 496 ? 0 : d < 970 ? 1 : 2
        trees.push({ center: [x, y, z], height, radius, yaw: rng(5) * Math.PI * 2, tone, detail })
      }
  }
  return trees
}
