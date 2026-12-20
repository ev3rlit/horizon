import { footingScale } from './support'
import { bend, truckYaw } from './tyre'
// Compacted sand against the foot of station 07. The same field defines the
// crest seen against the paint, the ground normal and the walkable surface.
function lattice(x: number, z: number) {
  let n = Math.imul(x, 0x17609bb9) ^ Math.imul(z, 0x7feb352d)
  n = Math.imul(n ^ (n >>> 16), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
const ease = (x: number) => x * x * (3 - 2 * x)
const smooth = (x: number) => ease(Math.min(1, Math.max(0, x)))
export function noise(x: number, z: number) {
  const u = Math.floor(x),
    v = Math.floor(z)
  const a = ease(x - u),
    b = ease(z - v)
  return (
    ((1 - a) * lattice(u, v) + a * lattice(u + 1, v)) * (1 - b) +
    ((1 - a) * lattice(u, v + 1) + a * lattice(u + 1, v + 1)) * b
  )
}
function bank(x: number, z: number, radius: number) {
  const flow = noise(x * 0.154, z * 0.218)
  const drift = noise(x * 0.324 + flow, z * 0.558 + flow * 0.9)
  const wave = noise(x * 0.71 + drift * 0.45, z * 1.66 + flow)
  const crust = noise(x * 2.32, z * 3.94 + drift)
  const r = radius - 31.3 - 0.47 * (wave - 0.5) - 0.8 * (drift - 0.5)
  const berm = 1.36 + 1.4 * flow + 0.46 * drift
  const depth = Math.max(0, Math.min(1, 1 - (r - 0.46) / (berm * 1.48)))
  const height = 0.425 + 0.94 * flow + 0.39 * drift + 0.41 * (wave - 0.5) + 0.11 * (crust - 0.5)
  // A narrow scoured channel, a secondary rippled bank and a long skirt.
  const channel = Math.exp(-((r - berm) ** 2) * 4.9)
  const second = Math.exp(-((r - berm - 1.03) ** 2) * 1.45)
  const bottom = 0.47 * second * (0.12 + wave * drift) + 0.078 * (crust - 0.42)
  return Math.max(-0.026, height * depth ** 1.44 * (1 - 0.58 * channel) + bottom - 0.041)
}
export function depositedHeight(x: number, z: number, cx = 64, cz = 94, k = 1) {
  const setback = cx === 64 ? 31 * (1 - footingScale(Math.atan2(x - cx, z - cz))) : 0
  const r = Math.hypot(x - cx, z - cz) / k + setback
  return r < 29.5 || r > 39 ? 0 : Math.max(0, bank(x, z, r)) * k
}
export function depositField(vertices: number[], indices: number[], cx = 64, cz = 94, scale = 1) {
  const slices = cx === 64 ? 1184 : 280,
    rows = cx === 64 ? 51 : 15
  const start = vertices.length / 7
  const stride = rows + 1
  for (let j = 0; j < slices; j++) {
    const angle = (j * Math.PI * 2) / slices
    const a = Math.cos(angle),
      b = Math.sin(angle)
    const setback = cx === 64 ? 31 * (1 - footingScale(Math.atan2(a, b))) : 0
    for (let k = 0; k <= rows; k++) {
      const r = 29.5 + (9.5 * k) / rows
      const x = cx + a * (r - setback) * scale,
        z = cz + b * (r - setback) * scale
      const y = k === rows || !k ? -0.04 : bank(x, z, r)
      vertices.push(x, y * scale, z, 0, 1, 0, 8)
      if (k) {
        const u = start + j * stride + k
        const v = start + ((j + 1) % slices) * stride + k
        indices.push(u, v, v - 1, u, v - 1, u - 1)
      }
    }
  }
  for (let j = 0; j < slices; j++) {
    for (let k = 1; k < rows; k++) {
      const i = 7 * (start + j * stride + k)
      const prev = 7 * (start + ((j + slices - 1) % slices) * stride + k)
      const next = 7 * (start + ((j + 1) % slices) * stride + k)
      const ax = vertices[next] - vertices[prev],
        ay = vertices[next + 1] - vertices[prev + 1],
        az = vertices[next + 2] - vertices[prev + 2]
      const bx = vertices[i + 7] - vertices[i - 7],
        by = vertices[i + 8] - vertices[i - 6],
        bz = vertices[i + 9] - vertices[i - 5]
      const nx = ay * bz - az * by,
        ny = az * bx - ax * bz,
        nz = ax * by - ay * bx
      const length = Math.hypot(nx, ny, nz)
      vertices[i + 3] = nx / length
      vertices[i + 4] = ny / length
      vertices[i + 5] = nz / length
    }
  }
}

// Wind scours the step and piles fine salt along the lee of the sill.
// Use a single height field around the corner, including the walking surface.
export function cabinSalt(x: number, z: number) {
  if (x < 9.4 || x > 18.7 || z < 39.6 || z > 46.4) return 0
  const dx = 10.926 - x,
    dz = 41.3 - z
  const shell = Math.hypot(Math.max(0, dx), Math.max(0, dz)) + Math.min(0, Math.max(dx, dz))
  if (shell > 1.44 || shell < -0.18) return 0
  const lee = noise(0.813 * x + 0.16 * z, 1.011 * z)
  const wind = noise(2.263 * x - 0.84 * z, 3.88 * z + 0.97 * lee)
  const wash = noise(8.1 * x + 1.5 * wind, 10.3 * z + 0.7 * lee)
  const frost = noise(27.1 * x - 2.81 * z, 34.2 * z)
  const scour = 1 - smooth((x - 15.27) / 0.72)
  const start = smooth((shell + 0.18) / 0.14)
  const end = smooth((46.21 - z) * 1.73)
  const front = smooth((x - 10.62) * 0.94)
  const width = 0.27 + 0.67 * lee + 0.21 * wind
  const r = (shell + (wind - 0.48) * 0.134 + (wash - 0.5) * 0.063) / width
  const crest = Math.exp(-(((r - 0.17) / 0.356) ** 2))
  const flutes = Math.exp(-(((r - 0.697) / 0.175) ** 2)) * wind
  const height =
    0.073 + 0.241 * lee + 0.057 * (wind - 0.5) + 0.066 * (wash - 0.5) + 0.043 * (frost - 0.5)
  const pack = (0.73 * crest + 0.231 * flutes + 0.361 * smooth(1 - r)) * height
  return start * end * scour * (0.47 + 0.53 * front) * Math.max(0, pack - 0.006)
}

export function cabinDeposit(vertices: number[], indices: number[]) {
  const nx = 164,
    nz = 174
  const step = 0.04
  const grid = new Int32Array((nx + 1) * (nz + 1)).fill(-1)
  const height = new Float32Array(grid.length)
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) height[j * (nx + 1) + i] = cabinSalt(9.47 + i * step, 39.57 + j * step)
  function point(k: number) {
    if (grid[k] !== -1) return grid[k]
    const i = k % (nx + 1),
      j = Math.floor(k / (nx + 1))
    const u = (height[k - 1] ?? 0) - (height[k + 1] ?? 0)
    const v = (height[k - nx - 1] ?? 0) - (height[k + nx + 1] ?? 0)
    const r = Math.hypot(u, 2 * step, v)
    grid[k] = vertices.length / 7
    vertices.push(9.47 + i * step, height[k] - 0.004, 39.57 + j * step, u / r, (2 * step) / r, v / r, 98)
    return grid[k]
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i,
        b = a + nx + 1
      if (Math.max(height[a], height[b], height[a + 1], height[b + 1]) <= 0.001) continue
      indices.push(point(a), point(b), point(a + 1), point(a + 1), point(b), point(b + 1))
    }
  }
}

// Blown-out spoil along the inside of the return track. Its crest follows
// the bend but gradually wanders as the grains spill across the downwind side.
export function wheelBank(vertices: number[], indices: number[]) {
  const first = vertices.length / 7
  const [cx, cz, radius] = bend
  const start = Math.PI / 2 + truckYaw
  const range = Math.PI - truckYaw
  const samples = 781,
    width = 36,
    stride = width + 1
  for (let j = 0; j <= samples; j++) {
    const t = j / samples
    const angle = start + range * t
    const d = angle * (radius - 1.65)
    const long = noise(d * 0.359, 14.15)
    const hill = noise(d * 1.31, 9.1)
    const wave = noise(d * 2.99, 6.27)
    const washout =
      Math.min(1, t * 9, (1 - t) * 5) *
      ease(Math.min(1, Math.max(0, (long * 0.79 + hill * 0.21 - 0.19) * 2.3)))
    const bend = 0.41 * (long - 0.5) + 0.235 * (hill - 0.5) + 0.073 * (wave - 0.5)
    for (let k = 0; k <= width; k++) {
      const across = k / width
      const r = radius - 3.36 + 2.19 * across
      const fractures = noise(d * 5.21 + across * 1.52, across * 4.76)
      const u = r - (radius - 1.84 + bend) + 0.137 * (fractures - 0.5)
      const slope = u > 0 ? 0.17 + 0.089 * wave : 0.23 + 0.33 * long
      const protrusion = Math.exp(-((u / slope) ** 2))
      const lip = Math.exp(-(((u + 0.617) / 0.216) ** 2)) * (0.17 + 0.24 * hill)
      const height = (0.061 + 0.081 * hill + 0.069 * wave + 0.115 * (fractures - 0.5)) * washout
      const taper = ease(Math.min(1, across * 4.8, (1 - across) * 5, t * 23, (1 - t) * 21))
      const y = taper * (height * (protrusion + lip) + 0.018 * (fractures - 0.5)) - 0.012
      // Material 98 follows the local salt level and blends into its slope
      // as the thin apron disappears, including where it meets a footprint.
      vertices.push(cx + r * Math.cos(angle), y, cz + r * Math.sin(angle), 0, 1, 0, 98)
      if (k === 0 || j === 0) continue
      const a = first + j * stride + k,
        b = a - stride
      indices.push(b - 1, b, a, b - 1, a, a - 1)
    }
  }
  for (let j = 1; j < samples; j++) {
    for (let k = 1; k < width; k++) {
      const i = 7 * (first + j * stride + k)
      const rise = vertices[i + 7 * stride + 1] - vertices[i - 7 * stride + 1]
      const across = vertices[i + 8] - vertices[i - 6]
      const angle = start + (range * j) / samples
      const sin = Math.sin(angle),
        cos = Math.cos(angle)
      const alongSlope = (rise * samples) / (2 * range * (radius - 3.36 + (2.19 * k) / width))
      const radialSlope = (across * width) / 4.38
      const x = sin * alongSlope - cos * radialSlope,
        z = -cos * alongSlope - sin * radialSlope
      const len = Math.hypot(x, z, 1)
      vertices[i + 3] = x / len
      vertices[i + 4] = 1 / len
      vertices[i + 5] = z / len
    }
  }
}
