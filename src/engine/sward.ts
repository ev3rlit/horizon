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
// A colony tile owns its roots, including offspring from neighbouring
// parents. Their reach is shorter than one parent cell in every direction.
const parents = 4,
  nurseGrid = 7,
  maxFamily = 10
export function grassCapacity(band: number, colonies: boolean) {
  return colonies && band === 0
    ? nurseGrid ** 2 + (parents + 2) ** 2 * maxFamily
    : grassBands[band].columns ** 2
}
export function grassBuffers(band: number, colonies = false) {
  const clustered = colonies && band === 0
  const length = grassCapacity(band, clustered) * 4
  return {
    roots: new Float32Array(length),
    traits: new Float32Array(length),
    slopes: new Float32Array(clustered ? length : length / 2),
    gradeSize: clustered ? 4 : 2,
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
  function plant(
    x: number,
    z: number,
    angle: number,
    chance: number,
    size: number,
    stature = 1,
    tint = 0,
  ) {
    if (Math.max(Math.abs(x), Math.abs(z)) > 16000) return
    const { height: y, habitat: fit, dx, dz } = sample(x, z)
    if (y <= level + 0.12 || fit < 0.04 || dx * dx + dz * dz > 1.28 * 1.28) return
    const g = count * buffers.gradeSize
    slopes[g] = dx
    slopes[g + 1] = dz
    if (buffers.gradeSize === 4) {
      slopes[g + 2] = stature
      slopes[g + 3] = tint
    }
    const lane = count++ * 4
    roots[lane] = x
    roots[lane + 1] = y
    roots[lane + 2] = z
    roots[lane + 3] = fit
    traits[lane] = Math.cos(angle)
    traits[lane + 1] = Math.sin(angle)
    traits[lane + 2] = chance
    traits[lane + 3] = size
    low = Math.min(low, y)
    high = Math.max(high, y)
  }
  if (buffers.gradeSize === 4) {
    seedColonyTile(i, j, seed, plant)
  } else
    for (let r = 0; r < columns; r++)
      for (let c = 0; c < columns; c++) {
        const u = i * columns + c,
          v = j * columns + r
        const x = Math.fround((u + 0.035 + 0.93 * hash(u, v, salt)) * spacing)
        const z = Math.fround((v + 0.035 + 0.93 * hash(u, v, salt + 1)) * spacing)
        plant(x, z, hash(u, v, salt + 2) * Math.PI * 2, hash(u, v, salt + 3), hash(u, v, salt + 4))
      }
  return { count, low: count ? low : 0, high: count ? high : 0 }
}

// Move the scarce flowering shoots into a contiguous prefix of the
// instance stream. Both draws share the same roots and growth computation.
export const flowerThreshold = 0.905
export function floweringRoots({ roots, traits, slopes, gradeSize }: GrassBuffers, count: number) {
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
        swap(slopes, n, i, gradeSize)
      }
      n++
    }
  return n
}

// Each founder has a shared vigour, heading and degree of curing. Shoots
// spread along an ellipse, growing shorter and splaying out at the margin.
// Evaluate the halo by global cell address, then clip *after* rounding to
// GPU coordinates. No cached tile can move or duplicate a neighbour's roots.
function seedColonyTile(
  i: number,
  j: number,
  seed: number,
  plant: (
    x: number,
    z: number,
    heading: number,
    chance: number,
    size: number,
    stature: number,
    tint: number,
  ) => void,
) {
  const { size } = grassBands[0]
  const span = size / parents
  const x0 = i * size,
    z0 = j * size,
    x1 = (i + 1) * size,
    z1 = (j + 1) * size
  for (let a = -1; a <= parents; a++)
    for (let b = -1; b <= parents; b++) {
      const u = i * parents + a,
        v = j * parents + b
      const rnd = (k: number) => hash(u, v, seed + 7301 + k)
      const x = (u + 0.08 + 0.84 * rnd(0)) * span,
        z = (v + 0.08 + 0.84 * rnd(1)) * span
      const vigour = noise(x * 0.64 + z * 0.29, z * 0.77 - x * 0.19, seed + 315) * 0.69 + rnd(2) * 0.31
      const reach = 0.145 + 0.19 * rnd(3)
      if (x + reach < x0 || x - reach >= x1 || z + reach < z0 || z - reach >= z1) continue
      const heading = Math.PI * 2 * rnd(4)
      const cos = Math.cos(heading),
        sin = Math.sin(heading)
      const aspect = 0.46 + 0.41 * rnd(5)
      const tint = rnd(6) * 0.65 + vigour * 0.35
      const shoots = Math.round(4 + (maxFamily - 4) * smooth(0.21, 0.77, vigour))
      for (let k = 0; k < shoots; k++) {
        const key = 10 + 6 * k
        const t = Math.sqrt((k + rnd(key) * 0.6) / shoots)
        const angle = 2.399963 * k + 1.27 * rnd(key + 1)
        const along = reach * t * Math.cos(angle),
          across = reach * t * Math.sin(angle) * aspect
        const px = Math.fround(x + cos * along - sin * across),
          pz = Math.fround(z + sin * along + cos * across)
        if (px < x0 || px >= x1 || pz < z0 || pz >= z1) continue
        const stature = (0.74 + 0.39 * vigour) * (1.07 - 0.41 * t * t)
        plant(
          px,
          pz,
          heading + 0.84 * (rnd(key + 2) - 0.5) + t * Math.sin(angle),
          rnd(key + 3) * 0.81,
          0.16 + 0.84 * rnd(key + 4),
          stature,
          tint,
        )
      }
    }
  // Short shoots in the openings retain cover without filling every gap
  // with another mature tussock. No flowers on this juvenile layer.
  for (let a = 0; a < nurseGrid; a++)
    for (let b = 0; b < nurseGrid; b++) {
      const u = i * nurseGrid + a,
        v = j * nurseGrid + b
      const rnd = (k: number) => hash(u, v, seed + 9120 + k)
      plant(
        Math.fround(((u + 0.03 + 0.94 * rnd(0)) * size) / nurseGrid),
        Math.fround(((v + 0.03 + 0.94 * rnd(1)) * size) / nurseGrid),
        rnd(2) * Math.PI * 2,
        rnd(3) * 0.47,
        rnd(4) * 0.88,
        0.41 + 0.25 * rnd(5),
        rnd(6),
      )
    }
}
