// Display study for framing only. All grain, scuffs and panel joints use
// world-space metres so a second camera sees the same surface details.
// These values never enter the path tracer, its linear passes or the audit.
import type { Finish } from '../../../examples/studio/polar-relay/reference/instances'
import type { Vec } from '../../../src/reference/math'

export const clamp = (v: number) => Math.max(0, Math.min(1, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (v: number) => v * v * (3 - 2 * v)
function hash(i: number, j: number) {
  let h = Math.imul(i, 0x1f123bb5) ^ Math.imul(j, 0x5f356495)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function noise(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y)
  const a = smooth(x - i),
    b = smooth(y - j)
  return mix(mix(hash(i, j), hash(i + 1, j), a), mix(hash(i, j + 1), hash(i + 1, j + 1), a), b)
}

export function sky(x: number, y: number): Vec {
  const bank =
    noise(x * 3 + 2.75, y * 3.8) * 12 + noise(x * 11, y * 8 + 2) * 6 + noise(x * 29, y * 29) * 2.9
  const high = clamp(0.21 + y * 1.2)
  const cloud = noise(x * 4.29 + y * 1.6 + 2.1, y * 6.7)
  const wisp = noise(x * 36 + y * 47, y * 19) + 0.35 * noise(x * 152, y * 128)
  const u = bank + 5 * (1 - x * x) + high * 27 + (cloud - 0.45) * 16 + (wisp - 0.7) * 3.7
  return [67 + u, 147 + u * 1.06, 193 + u * 1.13]
}

const colours: Record<Finish, Vec> = {
  snow: [85, 169, 220],
  frost: [72, 149, 192],
  enamel: [42, 120, 158],
  patch: [45, 114, 150],
  steel: [25, 76, 107],
  zinc: [42, 96, 123],
  iron: [12, 41, 60],
  rubber: [6, 21, 34],
  glass: [16, 52, 77],
  ochre: [116, 80, 32],
  oxide: [136, 57, 35],
  casing: [49, 113, 147],
  guard: [55, 110, 125],
  impeller: [9, 21, 29],
}

// Wind-scoured crust, longitudinal scraper grooves and short broken patches
// of exposed blue ice. The high frequencies fade as the ray footprint grows.
function crust(x: number, d: number, distance: number): Vec {
  const wave = noise(x * 1.8, d * 0.84)
  const fine = clamp(1.68 - distance * 0.055)
  const grains = noise(x * 106, d * 87)
  const ox = noise(x * 24, d * 19)
  const warp = x + 0.091 * wave + 0.043 * noise(x * 5.4, d * 2.8) + 0.012 * ox
  const drift = noise(warp * 2.7, d * 0.81)
  const ridges = noise(warp * 10, d * 2.25)
  const edge = clamp((x - 0.51) * 1.8) + clamp((-x - 6.47) * 2.76)
  const grit = noise(warp * 44, d * 8.1)
  const scar = 0.31 * drift + 0.24 * noise(warp * 13, d * 4.2) + 0.21 * grit + 0.14 * ox + 0.1 * grains
  const bare = clamp((scar + 0.094 * edge - 0.646) * 15)
  const fracture = clamp((noise(warp * 7.2, d * 3.4) + 0.14 * edge - 0.54) * 4)
  const cut = clamp((grit + 0.24 * ridges + 0.22 * wave + 0.23 * ox - 1.16) * 7)
  const track = clamp(1.2 - Math.abs(Math.sin(2.44 * warp + 0.13 * wave)) * 6)
  const streaks = clamp((noise(104 * warp, d * 5.4) + grains * 0.35 + track * 0.34 - 1.14) * 10)
  // Broken impressions left by tyres and equipment. Jitter and warp each
  // cell in metres so marks vary in depth, length and direction.
  const sx = (warp + 0.045 * ox) * 2.36,
    sy = (d + 0.094 * wave) * 0.87
  const ix = Math.floor(sx),
    iy = Math.floor(sy)
  const pressure = hash(ix, iy)
  const dx = sx - ix - 0.27 - 0.45 * hash(ix + 17, iy)
  const dy = sy - iy - 0.28 - 0.39 * hash(ix, iy + 37)
  const shear = (hash(iy, ix) - 0.5) * 0.43
  const load = clamp(1 - ((dx + dy * shear) ** 2 * 24 + dy * dy * 12))
  const print = clamp(
    (load * 0.39 + pressure * 0.29 + ox * 0.18 + grains * 0.21 + grit * 0.17 - 0.757) * 11,
  )
  const lane = clamp((noise(warp * 7, d * 1.9) + 0.24 * drift - 0.79) * 5)
  const furrow = clamp((noise(45 * warp, 2.5 * d) + 0.37 * grains - 0.9) * 4) * lane
  const patches =
    clamp((bare * 0.97 + cut * 0.61 + streaks * 0.63) * fine) * (0.21 + 0.79 * fracture) +
    (print * 0.69 + furrow * 0.36) * fine
  const slope =
    (noise(warp * 44 + 0.42, d * 8.1) - grit) * 0.85 + (noise(x * 106 + 0.92, d * 87) - grains) * 0.58
  const relief = Math.max(
    0.23,
    1 +
      (drift - 0.49) * 0.094 +
      (ridges - 0.52) * 0.051 +
      (grains - 0.5) * 0.072 * fine -
      patches * (0.64 + 0.85 * slope) +
      slope * (0.051 + cut * 0.19) * fine -
      edge * 0.098 -
      clamp((-x - 1.66) * 0.68) * 0.041,
  )
  const shade = clamp(distance / 17) * 0.035 - wave * 0.027
  return [84 * relief + 29 * shade, 169 * relief + 110 * shade, 220 * relief + 121 * shade]
}

const repeat = (x: number, period: number) => Math.abs(x - period * Math.round(x / period))
export function surface(
  mat: Finish,
  x: number,
  y: number,
  d: number,
  nx: number,
  ny: number,
  nz: number,
  distance: number,
): Vec {
  if (mat === 'snow' && ny > 0.9) return crust(x, d, distance)
  const base = colours[mat]
  const s = ny * x + x * nz + d * nx,
    t = y + ny * d
  const age = noise(s * 4.9, t * 1.92)
  const grit = noise(s * 58, t * 61)
  const markings = noise(s * 18, t * 14)
  let light = 0.93 + ny * 0.24 + nx * 0.15 + nz * 0.06 + (age - 0.5) * 0.078 + (grit - 0.5) * 0.063
  if ((mat === 'enamel' || mat === 'patch') && Math.abs(ny) < 0.2) {
    light += clamp(nz) * 0.056
    const v = repeat(t + 0.36, 2.39),
      u = repeat(s + 0.29, 1.74)
    const seam = Math.min(u, v)
    const bolt = repeat(s + 0.22, 1.74) < 0.026 && repeat(t, 0.377) < 0.024
    const dirt = clamp((noise(s * 13, t * 0.66) + 0.36 * age - 0.858) * 4)
    light += 0.083 * (hash(Math.floor((s + 0.29) / 1.74), Math.floor((t + 0.36) / 2.39)) - 0.5)
    light += seam < 0.011 ? -0.15 : seam < 0.024 ? 0.051 : 0
    // Runoff from the panel fixings: a short ochre stain, a thin dark
    // line and intermittent chipped paint. Vary each seam in world units.
    const runoff = repeat(s + 0.212 + 0.019 * (age - 0.5), 1.74)
    const wet = clamp(1 - runoff * 18) * clamp((dirt + grit * 0.36 - 0.41) * 2.6)
    const chips = clamp((markings + grit * 0.31 - 1.085) * 8)
    light -= bolt ? 0.39 : 0
    light -= dirt * 0.072 + chips * 0.25
    return [base[0] * light + wet * 34, base[1] * light - wet * 16, base[2] * light - wet * 47]
  } else if (mat === 'glass') {
    const reflection = noise(s * 3 + t * 2.4, t * 2) * 0.84 + noise(s * 44, t * 3) * 0.31
    const glaze = clamp((reflection - 0.76) * 1.8)
    light += 0.53 * noise(s * 1.7 + t, t * 2) - 0.15 + 0.18 * grit
    return [base[0] * light + glaze * 45, base[1] * light + glaze * 83, base[2] * light + glaze * 91]
  } else if (mat === 'iron' || mat === 'steel' || mat === 'frost') {
    const rim = clamp((ny + 0.16) * 1.8)
    const ice = clamp((age * 0.41 + grit * 0.24 + markings * 0.35 - 0.56) * 7)
    light += 0.21 * rim + 0.17 * (markings - 0.5)
    if (mat === 'frost') light -= ice * 0.68
    else {
      const flecks = clamp((grit * 0.64 + noise(s * 179, t * 62) * 0.36 - 0.64) * 6)
      const cover = clamp(ice * (0.25 + 0.6 * rim) + flecks * (0.14 + rim * 0.48))
      return [
        mix(base[0] * light, 77, cover),
        mix(base[1] * light, 152, cover),
        mix(base[2] * light, 189, cover),
      ]
    }
  }
  return [base[0] * light, base[1] * light, base[2] * light]
}
