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
  const random = sequence(seed)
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
      const ridge = 17 * Math.exp(-((z - 516) ** 2 / 50000 + (x + 355) ** 2 / 92000))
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
  const height = (x: number, z: number) => {
    const a = Math.floor(x),
      b = Math.floor(z),
      u = x - a,
      v = z - b
    return (
      ((1 - u) * raster[index(a, b)] + u * raster[index(a + 1, b)]) * (1 - v) +
      ((1 - u) * raster[index(a, b + 1)] + u * raster[index(a + 1, b + 1)]) * v
    )
  }
  // Shade follows the sun vector. Separate the canopy and the raking shadow:
  // either can affect undergrowth without changing the tree distribution.
  function tree(x: number, z: number, h: number, pine: boolean) {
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
      const x = a + random() * 4,
        z = b + random() * 4
      const at = index(Math.floor(x), Math.floor(z))
      const slope = Math.abs(height(x + 2, z) - height(x - 2, z)) * 0.25
      const edge = n(x, z, 128) + 0.54 * n(x + 71, z, 32) + 0.27 * n(x, z + 8, 8)
      const density = saturate(0.245 + edge * 3.37 - 0.9 * slope - 0.005 * raster[at])
      let chance = density,
        age = 1
      if (x * x + z * z < 360000) {
        const wood =
          saturate((z - 172 - 28 * Math.sin(x * 0.016) + edge * 54) / 35) *
          saturate((x + 78 + edge * 60) / 45) *
          saturate((327 - z + edge * 105) / 64)
        const near =
          saturate((x - 44 - 9 * Math.cos(z * 0.076) + edge * 20) / 19) *
          saturate((145 - z + edge * 72) / 29)
        const other = saturate((-z - 70 + edge * 120) / 77) * saturate((x + 60 + edge * 50) / 90)
        const strip = saturate(1 - Math.abs(z - 510 - 28 * Math.cos(x * 0.021) - edge * 30) / 21)
        const inner = Math.max(wood * 0.74, near * 0.87, other * 0.9, strip * 0.25)
        const w = smooth(saturate((x * x + z * z - 181000) / 179000))
        const lee =
          saturate((-x - 95 + edge * 44) / 55) * saturate((z - 194) / 94) * saturate((559 - z) / 78)
        chance = inner * (1 - w) + density * w * (1 - 0.97 * lee)
        age = 0.77 + 0.23 * w
      }
      if (random() >= chance) continue
      const conifer = random() < 0.38 + 0.88 * n(x, z + 457, 64)
      const size = (conifer ? 15 : 12) * age * (0.73 + random() * 0.64) * (0.92 + 0.24 * n(x, z, 32))
      tree(x, z, size * (random() < 0.16 ? 0.26 + 0.36 * random() : 1), conifer)
    }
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
    tree(x, z, h, true)
  const halfData = new Float16Array(raster)
  return { height, trees: new Float32Array(trees), data: new Uint16Array(halfData.buffer) }
}

export type Land = ReturnType<typeof survey>
