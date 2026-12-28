import { sampleRaster } from '@everlight/rendering/features'
import { inlet } from '../inlet/ridge'
import type { Mesh, Vec3 } from '../spec'

export type Route = 'ford' | 'port'
export type Site = { x: number; s: number }
export type Stone = Site & { radius: number; height: number }
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const mix = (a: number, b: number, t: number) => a + t * (b - a)
const ramp = (a: number, b: number, x: number) => {
  const u = clamp((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}
const { sin, cos, abs, max, min } = Math
const noise = (x: number, s: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(s, 668265263) + 17
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
export function field(x: number, s: number) {
  const a = Math.floor(x),
    b = Math.floor(s),
    u = ramp(0, 1, x - a),
    v = ramp(0, 1, s - b)
  return mix(mix(noise(a, b), noise(a + 1, b), u), mix(noise(a, b + 1), noise(a + 1, b + 1), u), v)
}
function ridges(x: number, s: number) {
  return (
    abs(field(x * 0.016, s * 0.016) - 0.45) * 0.95 +
    abs(field(x * 0.053, s * 0.053) - 0.5) * 0.49 +
    abs(field(x * 0.147, s * 0.147) - 0.45) * 0.24 +
    field(x * 0.35, s * 0.35) * 0.064
  )
}

// s increases north (-Z). A negative bed is submerged; both channels join for |x| > 23 m.
export function channel(x: number, s: number) {
  const split = (1 - ramp(8, 26, abs(x))) * (8 + 1.7 * cos(0.26 * x))
  const current = sin(0.19 * x) * 2.8 + (field(x * 0.26, s * 0.29) - 0.5) * 0.69
  return abs(abs(s - 62 - current) - split)
}
export const dock = 2
export const yard = 72
const finish: Record<Route, number> = { ford: 126, port: yard }
export const end = (route: Route) => finish[route]
export const rocks: Stone[] = [
  { x: -7, s: 15, radius: 3.4, height: 5 },
  { x: 8, s: 23, radius: 3.8, height: 6.8 },
  { x: -6, s: 35, radius: 2.1, height: 3.5 },
  { x: 8, s: 43, radius: 2.7, height: 3 },
  { x: -11, s: 80, radius: 3.5, height: 4 },
  { x: 6.5, s: 102, radius: 2.7, height: 4.1 },
  { x: -7, s: 109, radius: 3, height: 6 },
  { x: 8, s: 118, radius: 4, height: 7 },
]

function shape(route: Route, x: number, s: number) {
  const d = abs(x)
  const rough = ridges(x, s)
  // Blend the surveyed range into the flanks outside the playable corridor.
  // Each route crops a different section of the same source as the inlet.
  const north = s - finish[route] - 12
  const horizon = max(north, d - 35, -s - 16)
  let summits = 0
  if (horizon > 0) {
    const ford = route === 'ford'
    const offset = ford ? 172 : -282
    const distance = Math.hypot(x * 0.64, s - (ford ? 36 : 18))
    const sx = (x * 5.32 + offset) * (s < 0 ? 1 + ramp(0, 70, -s) * -1.7 : 1)
    const sz = -clamp(425 + distance * 4.89, 580, 2530)
    const h = sampleRaster(inlet(), clamp(sx, -2032, 2032), sz, { filter: 'cubic' })
    const scale = ford ? 0.131 : 0.116
    const shoulder = (4 + 16 * field(x * 0.012, s * 0.013) + rough * 5) * ramp(0, 70, horizon)
    summits = mix(shoulder, max(0, h * scale) + shoulder * 0.34, ramp(10, 92, horizon))
  }
  if (route === 'ford') {
    const pass = 16 * (1 - ramp(-6, 41, s)) + 9 * ramp(85, 133, s)
    const bank = channel(x, s)
    const depth = 0.24 + 0.72 * ramp(3, 18, abs(x - 1)) + 0.07 * sin(0.64 * x + s * 0.32)
    const soil =
      0.45 +
      pass +
      ramp(3, 31, d) * (2.1 + rough * 8) * ramp(6, 24, abs(s - 62)) +
      (rough - 0.28) * (0.22 + 2.1 * ramp(2, 10, d)) +
      0.048 * sin(0.8 * x + s * 0.42) +
      0.026 * (field(x * 1.42, s * 1.39) - 0.5) +
      0.83 * ramp(4, 18, d) * (field(x * 0.28, s * 0.29) - 0.5)
    return mix(-depth, soil, ramp(1.7, 6.7, bank)) + summits
  }
  const path = 17 * (1 - ramp(-2, 32, s)) + dock
  const shoulder = ramp(2, 11, abs(x - 1.1 * sin(s * 0.25))) * (1.4 + 5 * rough)
  const valley =
    path +
    shoulder * (1 - ramp(13, 33, s)) +
    0.08 * sin(s * 1.6 + x) +
    0.034 * (field(x * 1.64, s * 1.3) - 0.5)
  const island = (1 - ramp(13, 23, d)) * (1 - ramp(82, 96, s)) * ramp(51, 60, s)
  const coast = mix(1 - ramp(25, 33, s), 1 - ramp(21, 48, s), ramp(1, 18, d))
  const bay = -2 + max(coast, island) * 4 + ramp(14, 20, d) * (field(x * 0.27, s * 0.26) - 0.5)
  return max(bay, mix(valley, -2, ramp(25, 36, s))) + summits
}

export const rgb = (a: Vec3, b: Vec3, k: number): Vec3 => [
  mix(a[0], b[0], k),
  mix(a[1], b[1], k),
  mix(a[2], b[2], k),
]
function tint(route: Route, x: number, s: number, h: number, ny: number): Vec3 {
  const mottling = field(x * 0.52, s * 0.52)
  const m = field(x * 0.086, s * 0.086) + 0.29 * (mottling - 0.5)
  const ford = route === 'ford'
  const track = ford ? abs(x - 1.9 * sin(s * 0.18)) : abs(x - 1.1 * sin(s * 0.25))
  const open = 1 - ramp(2, 9, track + 3.5 * (m - 0.55))
  const sediment = sin(s * 0.41 + x * 0.22 + 6 * m + 2 * mottling) * 0.5 + 0.5
  const moss = ramp(0.36, 0.71, m) * ramp(0.75, 2.85, h) * ramp(0.63, 0.94, ny) * (1 - open)
  const gravel: Vec3 = ford ? [0.027, 0.031, 0.036] : [0.107, 0.103, 0.099]
  const glassy = ramp(0.46, 0.89, sediment) * (1 - ramp(0, 1.5, h))
  const basalt = rgb(gravel, [0.011, 0.016, 0.018], glassy)
  const basaltWall = rgb([0.038, 0.055, 0.074], [0.108, 0.125, 0.131], m)
  const minerals = rgb(basaltWall, basalt, ramp(0.54, 0.86, ny))
  const lichen = rgb([0.038, 0.064, 0.034], [0.139, 0.158, 0.053], sediment)
  const soil = rgb(minerals, lichen, moss)
  const snow = ramp(31, 60, h - m * 12 + sediment * 7) * ramp(0.68, 0.921, ny + mottling * 0.167)
  const glacier = rgb(soil, [0.68, 0.75, 0.84], snow)
  const wet = ford ? mix(0.4, 1, ramp(0, 0.57, h)) : 1
  const grain = 0.63 + 0.4 * mottling + 0.36 * noise(Math.round(x * 10), Math.round(s * 10))
  const haze = ramp(55, 435, Math.hypot(x, max(0, s - finish[route]))) * 0.53
  const q = grain * wet
  return rgb([glacier[0] * q, glacier[1] * q, glacier[2] * q], [0.14, 0.2, 0.258], haze)
}

const margin = 169
function axis(from: number, to: number) {
  const a: number[] = []
  for (let i = from; i <= to; i += 0.5) a.push(i)
  for (let i = 1; i <= margin; i++) {
    const offset = i * 0.5 + 0.0062 * i * i + 0.000023 * i * i * i
    a.unshift(from - offset)
    a.push(to + offset)
  }
  return a
}
export type Terrain = {
  mesh: Mesh
  ground: (x: number, s: number) => number
  floor: (x: number, s: number) => number
}
const cache = new Map<Route, Terrain>()
/** Physics uses the actual two triangles per half-metre cell, including their diagonal. */
export function land(route: Route): Terrain {
  const found = cache.get(route)
  if (found) return found
  const x0 = -34,
    s0 = -12
  const xs = axis(x0, 34),
    ss = axis(s0, finish[route] + 12),
    w = xs.length,
    h = ss.length
  const uvs = new Float32Array(w * h * 2),
    positions = new Float32Array(w * h * 3),
    normals = new Float32Array(w * h * 3)
  const colors = new Float32Array(w * h * 4),
    indices = new Uint32Array((w - 1) * (h - 1) * 6)
  const y = (i: number) => positions[i * 3 + 1]
  let k = 0
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const t = j * w + i
      uvs.set([xs[i] / 2.8, -ss[j] / 2.8], 2 * t)
      positions.set([xs[i], shape(route, xs[i], ss[j]), -ss[j]], 3 * t)
      if (i + 1 < w && j + 1 < h) {
        indices.set([t, t + 1, t + w + 1, t, t + w + 1, t + w], k)
        k += 6
      }
    }
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const t = j * w + i,
        l = i ? 1 : 0,
        r = i + 1 < w ? 1 : 0,
        b = j ? w : 0,
        f = j + 1 < h ? w : 0
      const dx = (y(t + r) - y(t - l)) / (xs[i + r] - xs[i - l])
      const ds = (y(t + f) - y(t - b)) / (ss[j + f / w] - ss[j - b / w])
      // The increasingly sparse outer lattice keeps its low-frequency tangent.
      // Reconstruct unresolved crags from the same world-space strata without
      // changing the wheel contact plane in the central, playable corridor.
      const ridge = ramp(28, 80, max(abs(xs[i]), ss[j] - finish[route], -ss[j]))
      const crust = (x: number, s: number) =>
        field((x - 0.44 * s) * 0.48, s * 0.3) + 0.43 * field(x * 1.19, s * 1.54)
      const nx = dx + ridge * 0.299 * (crust(xs[i] + 0.64, ss[j]) - crust(xs[i] - 0.64, ss[j]))
      const ns = ds + ridge * 0.27 * (crust(xs[i], ss[j] + 0.64) - crust(xs[i], ss[j] - 0.64))
      const length = Math.hypot(nx, 1, ns)
      normals.set([-nx / length, 1 / length, ns / length], 3 * t)
      colors.set([...tint(route, xs[i], ss[j], y(t), 1 / length), 1], 4 * t)
    }
  const mesh: Mesh = { id: 'land.' + route, positions, indices, normals, colors, uvs }
  const ground = (x: number, s: number) => {
    if (x < x0 || x >= 34 || s < s0 || s >= finish[route] + 12) return shape(route, x, s)
    const u = 2 * (x - x0),
      v = 2 * (s - s0),
      i = Math.floor(u),
      j = Math.floor(v)
    const a = (margin + j) * w + margin + i,
      dx = u - i,
      ds = v - j
    return (
      y(a) * (1 - max(dx, ds)) + y(a + w + 1) * min(dx, ds) + y(a + (dx > ds ? 1 : w)) * abs(dx - ds)
    )
  }
  const floor = (x: number, s: number) =>
    route === 'port' && s >= 24.4 && s <= 82 && abs(x) <= 6.2 ? max(ground(x, s), dock) : ground(x, s)
  const terrain = { mesh, ground, floor }
  cache.set(route, terrain)
  return terrain
}
