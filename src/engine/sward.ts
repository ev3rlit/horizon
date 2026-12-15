import type { Ground, TerrainSurface } from './adaptive.js'
import { bedSampler } from './turf.js'
import { hash, noise } from './terrain.js'
import { smooth, clamp } from './time.js'

// Substrate for the whole mountain, including places no camera has visited.
// The scalar is independent of sun, current snow line and artist cover.
// A single interpolant drives the land, clump proxies and the blade roots.
export function grassHabitat(surface: TerrainSurface, normals: ArrayLike<number>, seed: number) {
  const { positions: p, runoff, shelter } = surface
  if (normals.length !== p.length) throw Error('지형 정점과 법선의 수가 일치하지 않습니다.')
  const scores = new Float32Array(p.length / 3)
  for (let i = 0; i < scores.length; i++) {
    const x = p[3 * i],
      z = p[3 * i + 2],
      up = normals[3 * i + 1]
    const incline = smooth(0.585, 0.93, up)
    if (incline === 0) continue
    const bed = noise((x * 0.76 - z * 0.65) / 137, (x * 0.65 + z * 0.76) / 89, seed + 781)
    const hummock = noise(x / 27 + bed * 0.81, z / 14, seed + 782)
    const soil = noise((x + 0.32 * z) / 6.4, (z - 0.32 * x) / 5.3, seed + 783)
    const shelterBonus = (shelter?.[i] ?? 0) * 0.15
    const drainage = runoff?.[i] ?? 0
    const moisture = 0.1 * smooth(0.04, 0.29, drainage) - 0.32 * smooth(0.46, 0.94, drainage)
    const deposit = 0.62 * (bed - 0.5) + 0.5 * (hummock - 0.5) + 0.35 * (soil - 0.5)
    scores[i] = clamp(incline * (0.75 + deposit + shelterBonus + moisture))
  }
  return scores
}

export const grassBands = [
  // Change the culling granularity while keeping every root's metre
  // spacing (7/37,22/35,46/24) and its random seed exactly stable.
  { size: (7 * 11) / 37, columns: 11, radius: 25 },
  { size: (22 * 14) / 35, columns: 14, radius: 139 },
  { size: 23, columns: 12, radius: 334 },
] as const

// Include a whole cell of padding before an old tile can be evicted.
// The clipped projected range and the shader fade share these endpoints.
export function grassReach(fov: number, rasterHeight: number, bladeHeight: number) {
  const projected = (Math.max(800, rasterHeight) * bladeHeight) / (2 * Math.tan((fov * Math.PI) / 360))
  return [
    Math.min(grassBands[0].radius, Math.max(14, projected / 10.5)),
    Math.min(grassBands[1].radius, Math.max(86, projected / 1.76)),
    Math.min(grassBands[2].radius, Math.max(182, projected / 0.79)),
  ] as const
}

export type GrassSite = { terrain: Ground; potential: Float32Array; seed: number; level: number }
export function grassBuffers(band: number) {
  const length = grassBands[band].columns ** 2 * 4
  return {
    roots: new Float32Array(length),
    traits: new Float32Array(length),
    slopes: new Float32Array(length / 2),
  }
}
export type GrassBuffers = ReturnType<typeof grassBuffers>

// Grid-stratified roots use absolute integer cell addresses. No index or
// RNG state depends on the active ring, camera, frame, or visitation order.
// Root XYZ and the habitat score use exactly the same triangle as the player.
export function fillGrassTile(
  site: GrassSite,
  band: number,
  i: number,
  j: number,
  buffers: GrassBuffers,
) {
  const { seed, level } = site
  const { roots, traits, slopes } = buffers
  const { size, columns } = grassBands[band]
  const spacing = size / columns
  const sample = bedSampler(site)
  let count = 0,
    low = Infinity,
    high = -Infinity
  const salt = seed + band * 119
  for (let r = 0; r < columns; r++)
    for (let c = 0; c < columns; c++) {
      const u = i * columns + c,
        v = j * columns + r
      const x = Math.fround((u + 0.035 + 0.93 * hash(u, v, salt)) * spacing)
      const z = Math.fround((v + 0.035 + 0.93 * hash(u, v, salt + 1)) * spacing)
      if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
      const { height: y, habitat: fit, dx, dz } = sample(x, z)
      if (y <= level + 0.12 || fit < 0.04) continue
      if (dx * dx + dz * dz > 1.28 * 1.28) continue
      const angle = hash(u, v, salt + 2) * Math.PI * 2
      const lane = count++ * 4
      slopes[lane / 2] = dx
      slopes[lane / 2 + 1] = dz
      roots[lane] = x
      roots[lane + 1] = y
      roots[lane + 2] = z
      roots[lane + 3] = fit
      traits[lane] = Math.cos(angle)
      traits[lane + 1] = Math.sin(angle)
      traits[lane + 2] = hash(u, v, salt + 3)
      traits[lane + 3] = hash(u, v, salt + 4)
      low = Math.min(low, y)
      high = Math.max(high, y)
    }
  return { count, low: count ? low : 0, high: count ? high : 0 }
}

// Move the scarce flowering shoots into a contiguous prefix of the
// instance stream. Both draws share the same roots and growth computation.
export const flowerThreshold = 0.905
export function floweringRoots({ roots, traits, slopes }: GrassBuffers, count: number) {
  const swap = (data: Float32Array, a: number, b: number, stride: number) => {
    for (let j = 0; j < stride; j++) {
      const i = a * stride + j,
        k = b * stride + j,
        tmp = data[i]
      data[i] = data[k]
      data[k] = tmp
    }
  }
  let n = 0
  for (let i = 0; i < count; i++)
    if (traits[4 * i + 3] > flowerThreshold) {
      if (i !== n) {
        swap(roots, n, i, 4)
        swap(traits, n, i, 4)
        swap(slopes, n, i, 2)
      }
      n++
    }
  return n
}
