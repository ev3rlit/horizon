import { toSurvey, lift } from './watershed'
import { sequence } from './planting'

// A 1 m survey with a periodic boundary. Ground, plant roots, shade and the
// walking camera sample the same bilinear surface, including across tile seams.
export const extent = 2048
const half = extent / 2
const mask = extent - 1
const saturate = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => x * x * (3 - 2 * x)
export const wrap = (x: number) => x - Math.floor((x + half) / extent) * extent
function noise(seed: number) {
  const random = sequence(seed)
  const grid = Float32Array.from({ length: extent * extent }, () => random() - 0.5)
  return (x: number, z: number, period: number) => {
    const n = extent / period - 1
    x /= period
    z /= period
    const i = Math.floor(x),
      j = Math.floor(z),
      u = smooth(x - i),
      v = smooth(z - j)
    const a = i & n,
      b = (i + 1) & n,
      c = (j & n) * extent,
      d = ((j + 1) & n) * extent
    return (
      (grid[a + c] * (1 - u) + grid[b + c] * u) * (1 - v) + (grid[a + d] * (1 - u) + grid[b + d] * u) * v
    )
  }
}

export function survey(seed: number) {
  const n = noise(seed + 569)
  const raster = new Float32Array(extent * extent * 4)
  const trees: number[] = []
  const index = (x: number, z: number) => (((z + half) & mask) * extent + ((x + half) & mask)) * 4
  // A sheltered hollow opens onto a line of trees below the western saddle.
  for (let z = -half; z < half; z++)
    for (let x = -half; x < half; x++) {
      const at = index(x, z)
      const fine = n(x, z, 16) * 1.2 + n(x + 37, z, 8) * 0.37 + n(x, z + 17, 4) * 0.14
      const roll =
        n(x, z, 512) * 125 +
        n(x + 132, z, 256) * 52 +
        n(x, z + 23, 128) * 17 +
        n(x + 33, z, 64) * 6 +
        n(x, z, 32) * 2.8
      const blend = smooth(saturate((x * x + z * z - 120000) / 610000))
      const low = -15 * Math.exp(-((z - 189) ** 2 / 22000 + (x * x) / 85000))
      const ridge = 33 * Math.exp(-((z - 453) ** 2 / 42100 + (x + 271) ** 2 / 53300))
      const peak = 69 * Math.exp(-((z + 245) ** 2 / 22000 + (x + 163) ** 2 / 26000))
      const hill = 20 * Math.exp(-((z - 277) ** 2 / 30000 + (x - 387) ** 2 / 30000))
      const spur = 2.56 * Math.exp(-((z - 42) ** 2 / 598 + (x - 18) ** 2 / 1800))
      const basin =
        low + ridge + peak + hill + spur + (0.025 + 0.1 * saturate((x * x + z * z) / 45000)) * roll
      raster[at] = basin + (roll - basin) * blend + fine * (0.34 + blend)
      raster[at + 1] = 1
      raster[at + 2] = saturate(
        0.435 +
          0.62 * n(x - 19, z + 96, 64) +
          0.31 * n(x, z, 32) +
          0.38 * n(x, z, 8) +
          0.46 * n(x, z, 2) +
          0.003 * raster[at],
      )
    }
  const sample = (x: number, z: number, channel: number) => {
    const a = Math.floor(x),
      b = Math.floor(z),
      u = x - a,
      v = z - b
    return (
      ((1 - u) * raster[index(a, b) + channel] + u * raster[index(a + 1, b) + channel]) * (1 - v) +
      ((1 - u) * raster[index(a, b + 1) + channel] + u * raster[index(a + 1, b + 1) + channel]) * v
    )
  }
  const height = (x: number, z: number) => {
    const { u, v } = toSurvey(x, z)
    return sample(u, v, 0) + lift(x, z)
  }
  // Integrate the surrounding canopy rather than changing exposure every
  // time a single leaf crosses the lens. Keep highlights bounded in develop.
  const shadeAtEye = (x: number, z: number, altitude: number) => {
    if (altitude > 18) return 0
    let cover = 0
    for (let j = -2; j <= 2; j++)
      for (let i = -2; i <= 2; i++) {
        const { u, v } = toSurvey(x + i * 2.6, z + j * 2.6)
        cover += sample(u, v, 3) * (0.54 + 0.46 * (1 - sample(u, v, 1)))
      }
    return 0.52 * smooth(saturate(cover / 15)) * smooth(saturate((18 - altitude) / 12))
  }
  // Shade follows the sun vector. Separate the canopy and the raking shadow:
  // either can affect undergrowth without changing the tree distribution.
  function tree(x: number, z: number, h: number, pine: boolean, random: () => number) {
    const type = (pine ? 4 : 0) + random() * 4
    trees.push(x, z, h, type)
    const r = h * (pine ? 0.24 : 0.34),
      width = r * 1.8
    for (let b = Math.floor(z - r - h * 0.56); b <= z + r; b++)
      for (let a = Math.floor(x - r); a <= x + h * 1.76; a++) {
        const at = index(a, b)
        const dx = a - x,
          dz = b - z
        const canopy = saturate(1 - (dx * dx + dz * dz) / (width * width))
        const shape =
          (dx - 1.06 * h) ** 2 / (width * width * 1.76) + (dz + 0.225 * dx) ** 2 / (r * r * 1.36)
        const cover = smooth(saturate((1.1 - shape) * 1.45))
        raster[at + 1] = Math.max(0.18, raster[at + 1] * (1 - 0.61 * cover - 0.2 * canopy))
        raster[at + 3] = Math.max(raster[at + 3], canopy)
      }
  }
  // Jittered cells avoid rows. Nested moisture basins, disturbance and slope
  // yield whole woods, gaps, mixed edges and regenerating scrub.
  for (let b = -half; b < half; b += 4)
    for (let a = -half; a < half; a += 4) {
      // A local change in one catchment must never move trees in another.
      const random = sequence(Math.imul((a + half) ^ seed, 0x534d19b3) ^ Math.imul(b + half, 0x71735c95))
      const x = a + random() * 4,
        z = b + random() * 4
      const at = index(Math.floor(x), Math.floor(z))
      const slope =
        Math.hypot(
          sample(x + 2, z, 0) - sample(x - 2, z, 0),
          sample(x, z + 2, 0) - sample(x, z - 2, 0),
        ) * 0.25
      const nx = n(x - 41, z + 93, 128) * 117 + n(x, z, 32) * 48 + n(x + 5, z + 41, 8) * 18
      const nz = n(x + 113, z, 128) * 126 + n(x - 31, z + 15, 32) * 43 + n(x + 7, z, 8) * 15
      const u = x + nx,
        v = z + nz
      const edge = n(u, v, 128) + 0.54 * n(x + 71, z, 32) + 0.27 * n(x, z + 8, 8)
      const density = saturate(0.418 + edge * 3.45 - 0.86 * slope - 0.005 * raster[at])
      let chance = density,
        age = 1
      const d2 = x * x + z * z
      if (d2 < 360000) {
        // Wind-swept ridges dry out; water gathers in branching hollows.
        const grove = (cx: number, cz: number, rx: number, rz: number) =>
          saturate((1 - ((u - cx) / rx) ** 2 - ((v - cz) / rz) ** 2 + edge * 0.63) * 1.9)
        const stream = z - 228 - 28 * Math.sin(x * 0.016) + 0.75 * nz - 0.1 * x
        const bank =
          saturate((72 - Math.abs(stream) + edge * 67) / 43) *
          saturate((u + 78 + edge * 85) / 104) *
          smooth(saturate((x + 50 + 0.23 * nx + Math.max(0, z - 156) * 0.55) / 59))
        const spur = grove(193, -3, 163, 98)
        const shade = grove(103, 28, 57, 97)
        const headland = grove(83, 22, 38, 55)
        const right = Math.max(spur, shade, headland, grove(294, 42, 137, 141))
        const clearing = saturate(
          (x -
            32 +
            0.31 * nx +
            Math.max(0, Math.abs(z) - 97) * 0.5 -
            17 * Math.sin(z * 0.076) * smooth(saturate((Math.abs(z) - 22) / 40))) /
            28,
        )
        const near = right * clearing
        const rear = Math.max(
          grove(171, -246, 278, 150),
          grove(385, -212, 168, 210),
          grove(-56, -339, 174, 182),
        )
        const fringe = grove(-384, 85, 119, 168)
        const saddle = grove(-271, 225, 49, 77)
        const strip = saturate(1 - Math.abs(z - 436 - 28 * Math.cos(x * 0.021) - nz * 0.46) / 27)
        const pocket = saturate(0.43 + 1.4 * n(x, z - 25, 32) + 0.58 * n(x + 39, z, 16))
        const inner = Math.max(
          bank * 0.83,
          near * 0.97,
          rear * 0.91,
          fringe * 0.91,
          saddle * 0.34,
          strip * 0.31 * pocket,
        )
        const w = smooth(saturate((d2 - 181000) / 179000))
        const lee = saturate((-u - 49) / 78) * saturate((v - 178) / 104) * saturate((601 - v) / 92)
        const exposed = smooth(saturate((raster[at] - 43 + edge * 12) / 18))
        chance = (inner * (1 - w) + density * w * (1 - 0.97 * lee)) * (1 - exposed)
        age = (0.67 + 0.35 * saturate(chance * 1.45) + 0.06 * w) * (1 - 0.26 * bank)
      }
      if (random() >= chance) continue
      const conifer = random() < 0.38 + 0.88 * n(x, z + 457, 64)
      const size = (conifer ? 15 : 13) * age * (0.73 + random() * 0.64) * (0.92 + 0.24 * n(x, z, 32))
      tree(x, z, size * (random() < 0.21 - chance * 0.11 ? 0.26 + 0.36 * random() : 1), conifer, random)
    }
  const stand = sequence(seed + 1709)
  for (const [x, z, h] of [
    [29, 41, 13.7],
    [33, 44, 15.1],
    [42, 45, 11],
    [32, 41, 8],
    [44, 50, 9],
    [26, 48, 7],
    [55, 65, 10],
    [38, 47, 9],
  ])
    tree(x, z, h, true, stand)
  // Small gaps in the overstorey break up the deep static shadow. This
  // term describes diffuse light. Close direct light still uses the sun map.
  for (let z = -half; z < half; z++)
    for (let x = -half; x < half; x++) {
      const at = index(x, z)
      if (raster[at + 1] >= 0.97) continue
      const aperture = smooth(
        saturate(0.21 + 1.3 * n(x - 7, z + 14, 8) + 0.97 * n(x + 8, z, 2) + 0.81 * n(x, z, 1)),
      )
      raster[at + 1] += (1 - raster[at + 1]) * (0.074 + 0.61 * aperture)
    }
  const halfData = new Float16Array(raster)
  return { height, shadeAtEye, trees: new Float32Array(trees), data: new Uint16Array(halfData.buffer) }
}

export type Land = ReturnType<typeof survey>
