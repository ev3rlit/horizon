import { readElevation, type ElevationGrid } from './elevation.js'
import { bilinear } from './shelter.js'
import { rad, smooth } from './time.js'
import type { World } from './world.js'

type Noise = (x: number, z: number, seed: number) => number

// Heading describes transport *toward* a bearing. A crest upstream can
// shelter a level toe even when the local normal faces the wind. Subtract
// the positive local tangent so a single inclined plane won't shelter itself.
export function vertexWindShadow(
  grid: ElevationGrid,
  positions: Float32Array,
  heading: number,
  relief: number,
  grade: readonly number[] = [0, 0],
) {
  const n = grid.side,
    texels = (n - 1) / 32000
  const dx = -Math.sin(rad(heading)),
    dz = Math.cos(rad(heading))
  const tilt = (grade[0] * dx + grade[1] * dz) * 0.001
  const values = new Float32Array(positions.length / 3)
  for (let i = 0; i < values.length; i++) {
    const x = positions[i * 3],
      z = positions[i * 3 + 2]
    const u = (x + 16000) * texels,
      v = (z + 16000) * texels
    const base = bilinear(grid.heights, n, u, v)
    let near = 0,
      horizon = 0
    for (let r = 31.25; r <= 500; r *= 2) {
      const h = bilinear(grid.heights, n, u + dx * r * texels, v + dz * r * texels)
      horizon = Math.max(horizon, (h - base) / r - tilt)
      if (r === 31.25) near = horizon
    }
    const fade = 1 - smooth(15500, 16000, Math.max(Math.abs(x), Math.abs(z)))
    values[i] = smooth(0.018, 0.24, ((horizon - near) * relief) / 1600) * fade
  }
  return values
}

// Gradual stoss slope, short slip face and a level toe. Keep the one-sided
// tangents at the crest. The maximum rise is bounded by local sand supply.
export function duneSection(phase: number) {
  const u = phase - Math.floor(phase)
  if (u < 0.82) {
    const t = u / 0.82
    return t * t * (1.77 - 0.77 * t)
  }
  const t = (1 - u) / 0.18
  return t * t * (2.1 - 1.1 * t)
}

// GLO-30 gives the major ridges and valley floors. Reconstruct a narrower
// divide where two rising flanks converge. Their intersection cannot lift
// a flat pan or a single tilted plane. The offsets are in world metres.
export function ergHeight(
  world: World,
  grid: ElevationGrid,
  x: number,
  z: number,
  spacing: number,
  height: number,
  sourceHeight: number,
  noise: Noise,
) {
  const source = world.terrain.elevation!
  const dunes = source.dunes!
  const a = rad(dunes.heading)
  const dx = Math.sin(a),
    dz = -Math.cos(a)
  const along = x * dx + z * dz
  const across = -x * dz + z * dx
  let ridge = 0
  const detail = source.ridgeDetail ?? 1
  if (detail > 0 && spacing < 80) {
    const sample = (offset: number) => readElevation(grid, x + dx * offset, z + dz * offset)
    const left = sample(-54),
      right = sample(54)
    const rise = left - sample(-108),
      fall = right - sample(108)
    // A razor-sharp intersection aliases on a triangle lattice. Use a
    // compact, C1 smooth minimum. The two flanks are unchanged outside
    // this vertical band, and the rounded divide never exceeds either.
    const band = 1.28
    const blend = dunes.transport ? Math.max(0, 1 - Math.abs(left + rise - right - fall) / band) : 0
    const lift = Math.min(left + rise, right + fall) - sourceHeight - 0.25 * band * blend * blend
    ridge =
      Math.max(0, Math.min(16, lift)) *
      smooth(0.4, 5, Math.min(rise, fall)) *
      (1 - smooth(15, 80, spacing)) *
      detail *
      (world.terrain.relief / 1600)
  }
  const lambda = dunes.wavelength
  if (!dunes.height || spacing >= lambda * 0.5) return height + ridge
  // A fine-grained floodplain carries fewer secondary dunelets. Keep the
  // surveyed alluvial grade. The threshold is in local scene metres.
  const level = dunes.playaLevel
  const sand = level === undefined ? 1 : smooth(level - 5, level + 19, height)
  if (!sand) return height + ridge
  const u = along / lambda,
    v = across / lambda
  const f = (x: number, y: number, k: number) => noise(x, y, world.seed + k)
  const swell = f(u * 0.27, v * 0.43, 131)
  const warp = f(u * 0.61, v * 1.22, 189) * 0.52 + swell * 1.6
  const supply = smooth(0.235, 0.765, f(u * 0.44 + warp * 0.2, v * 0.86, 143))
  const crest = duneSection(u + warp + 0.12 * f(u, v * 2.36, 704))
  const apron = duneSection(u * 2.33 + v * 0.63 + 1.82 * warp)
  const visible = 1 - smooth(0.075, 0.5, spacing / lambda)
  const secondary = (1 - smooth(0.029, 0.19, spacing / lambda)) * (1 - supply)
  const amplitude = sand * Math.min(dunes.height, lambda * 0.068)
  return (
    height + ridge + amplitude * ((crest - 0.29) * supply * visible + (apron - 0.33) * 0.28 * secondary)
  )
}
