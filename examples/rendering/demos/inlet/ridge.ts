import { createRaster, fields, gridOf, sampleRaster, type Raster } from '@everlight/rendering/features'
import dem from './sierra.json' with { type: 'json' }

// Each west-to-east row of the two adjacent Terrarium tiles starts at an absolute metre value.
function range() {
  const h = new Float32Array(256 * 512)
  for (const [row, encoded] of dem.rows.entries()) {
    const data = atob(encoded)
    let altitude = 0,
      column = 0
    for (let i = 0; i < data.length; i++) {
      const c = data.charCodeAt(i)
      altitude =
        c === 128
          ? data.charCodeAt(++i) * 256 + data.charCodeAt(++i)
          : altitude + (c >= 128 ? c - 256 : c)
      h[row * 256 + column++] = altitude
    }
    if (column !== 256) throw Error('손상된 산맥 고도 행')
  }
  // Look west. One source sample, roughly 31 m, spans 8 m in the diorama.
  return createRaster({ columns: 256, rows: 512, spacing: 8, origin: [-2560, -2048] }, h)
}
const clamp = (x: number) => Math.min(1, Math.max(0, x))
function ramp(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

// Catmull-Rom offsets every 50 m from the tidal flats upstream. Two bars separate the channels.
const west = [-43, -68, -117, -160, -137, -84, -122, -168, -153, -96, -126, -162, -136]
const east = [-13, -25, -59, -42, -60, -84, -122, -168, -153, -96, -126, -162, -136]
function bank(line: number[], z: number) {
  const u = clamp(z / 550) * 11
  const i = Math.floor(u),
    t = u - i
  const a = line[Math.max(0, i - 1)],
    b = line[i],
    c = line[i + 1],
    d = line[Math.min(12, i + 2)]
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}
export const channels = (z: number) => [bank(west, z), bank(east, z)] as const
// The sea and tributary use the same datum. Waves are deliberately absent from this function.
export const tidalLimit = 48
export const slope = 0.024
export function levelAt(z: number) {
  return Math.max(0, Math.min(512, z) - tidalLimit) * slope
}
const zField = fields.coordinate('z')
export const estuaryLevel = fields.multiply(
  fields.clamp(fields.subtract(zField, tidalLimit), 0, 512 - tidalLimit),
  slope,
)

// Rotated, decorrelated octaves perturb the shoreline, stream banks and till independently.
function random(x: number, z: number) {
  let n = Math.imul(x, 148193231) ^ Math.imul(z, 32452843) ^ 349242
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return (n ^ (n >>> 16)) / 2147483648
}
function noise(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = ramp(0, 1, x - i),
    v = ramp(0, 1, z - j)
  return mix(mix(random(i, j), random(i + 1, j), u), mix(random(i, j + 1), random(i + 1, j + 1), u), v)
}
function outwash(x: number, z: number, west: number, east: number, level: number) {
  const ground = noise((x + z * 0.6) / 133, (z - x * 0.6) / 133)
  const folds = noise(x / 41 + 7, (z + x * 0.31) / 41)
  const grit = noise((x + z * 0.44) / 14, (z - x * 0.44) / 14)
  const drift = ground * 12 + folds * 6 + grit * 2.1
  const shore = z - 15 * noise(x / 77, 1.22) - 5 * noise(x / 20, 9.38) - 0.7
  const left = Math.abs(x - west + drift * 0.6),
    right = Math.abs(x - east + folds * 4 - grit)
  const bed = Math.min(left - 13 - ground * 6 - grit * 1.4, right - 7.1 - folds * 2.5 - grit * 0.8)
  const away = ramp(6, 85, bed)
  const flat = level + 1.4 + ground * 1.23 + folds * 0.73 + grit * 0.38
  // Slip faces on the right, boulder fields on the left; no mirrored valley.
  const spur = ramp(0, 255, z * 0.8 + x * 0.55 + drift) * ramp(-40, 55, x - drift)
  const buttress = ramp(15, 215, x + drift * 2 + z * 0.14) * ramp(-255, 25, z + drift * 2)
  const point = ramp(50, 245, -x - 110 + drift * 2) * ramp(-280, 70, z - x * 0.1 + drift * 2)
  const ridge = spur * 78 + buttress * 99 + point * 116
  const crag = 1 - Math.abs(noise((x - z * 0.52) / 9, (z + x * 0.4) / 22))
  const fracture = 1 - Math.abs(noise((x - 0.25 * z) / 31, z / 71))
  const rock =
    ridge * (0.79 + 0.28 * ground + 0.115 * folds + 0.048 * grit + 0.12 * crag + 0.21 * fracture)
  const spill = Math.max(0, 1 - Math.abs(shore - 8) / 38) * noise(x / 6, z / 6) * 0.17
  const sand = mix(Math.max(-14, shore * 0.095), flat + away * (2.5 + ground * 1.9), ramp(0, 23, shore))
  const banks = mix(level - 2.55, sand + rock * away, ramp(-8, 11, bed))
  return mix(sand + rock, banks, ramp(-70, -8, z)) + spill
}

let cached: Raster | undefined
export function inlet() {
  if (cached) return cached
  const rangeDEM = range()
  const grid = gridOf({ size: [4096, 3072], spacing: 4, center: [0, -1024] })
  const data = new Float32Array(grid.rows * grid.columns)
  for (let j = 0; j < grid.rows; ++j) {
    const z = grid.origin[1] + j * grid.spacing
    const [west, east] = channels(z),
      level = levelAt(z)
    for (let i = 0; i < grid.columns; ++i) {
      const x = grid.origin[0] + i * grid.spacing
      let h = -18
      if (z < -250) {
        const m = sampleRaster(rangeDEM, z, x, { filter: 'cubic' })
        const foot = -z - 435 + 128 * noise(x / 151, z / 175) + 46 * noise(z / 61, x / 52)
        const rocky =
          noise((x - z * 0.4) / 28, (z + x * 0.4) / 28) * 6 +
          noise(z / 11, x / 11) * 2.9 +
          noise(z / 5.3, x / 5.8) * 0.96
        h = Math.max(-25, (m - 2390) * 0.305 + rocky)
        h = mix(-22, h, ramp(0, 725, foot))
      }
      if (z > -375) {
        const close = outwash(x, z, west, east, level)
        h = mix(h, close, ramp(-375, -250, z))
      }
      data[j * grid.columns + i] = h
    }
  }
  return (cached = createRaster(grid, data))
}

// Velocity follows the local tangent of the nearer stream. Taper it over the bars and offshore.
export function currents() {
  const grid = gridOf({ size: [512, 640], spacing: 4, center: [-96, 192] })
  const flow = new Float32Array(grid.columns * grid.rows * 2)
  for (let j = 0; j < grid.rows; j++) {
    const z = grid.origin[1] + j * grid.spacing
    const center = channels(z),
      ahead = channels(z - 2),
      behind = channels(z + 2)
    for (let i = 0; i < grid.columns; i++) {
      const x = grid.origin[0] + i * grid.spacing
      const k = Math.abs(x - center[0]) < Math.abs(x - center[1]) ? 0 : 1
      const dx = (ahead[k] - behind[k]) / 4
      const speed =
        (2.35 * ramp(2, 64, z) * ramp(k ? 11 : 20, 0, Math.abs(x - center[k]))) / Math.hypot(1, dx)
      const index = 2 * (i + j * grid.columns)
      flow[index] = speed * dx
      flow[index + 1] = -speed
    }
  }
  return createRaster(grid, flow, 2)
}
