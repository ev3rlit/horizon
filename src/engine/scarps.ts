import type { World } from './world.js'
import type { Ground } from './adaptive.js'
import { type Boulder, seat, surfaceAt, substrateAt } from './rocks.js'
import { hash } from './terrain.js'
import { clamp, smooth } from './time.js'

export interface Scarp {
  x: number
  z: number
  nx: number
  nz: number
  span: number
  height: number
  dip: number
  level: number
  depth: number
  crest: number
  erosion: number
}

// The author sets a search area. The survey supplies aspect, exposure and
// bedding. A playa, a plain or a ridge without uphill support yields none.
export function scarpSites(world: World, terrain: Ground) {
  const placed: Scarp[] = []
  const fields = world.terrain.elevation?.piedmont?.scarps ?? []
  const y = (x: number, z: number) => surfaceAt(terrain, x, z)
  for (const {
    center: [cx, cz],
    radius,
    span,
    count,
  } of fields) {
    const candidates: { seat: Scarp; score: number }[] = []
    const r = Math.max(3, span * 0.18)
    const salt = world.seed ^ Math.imul(Math.floor(cx), 31337) ^ Math.floor(cz)
    for (let i = 0; i < 224; i++) {
      const u = (k: number) => hash(i, k, salt)
      const a = u(0) * Math.PI * 2
      const d = radius * Math.sqrt(u(1))
      const x = cx + d * Math.sin(a),
        z = cz + d * Math.cos(a)
      if (Math.max(Math.abs(x), Math.abs(z)) + span >= 16000) continue
      const rock = substrateAt(terrain, x, z)?.rock ?? 0
      if (rock < 0.19) continue
      const dx = y(x - r, z) - y(x + r, z),
        dz = y(x, z - r) - y(x, z + r)
      const grade = Math.hypot(dx, dz) / (2 * r)
      if (grade < 0.23) continue
      const angle = Math.atan2(dx, dz) + (u(2) - 0.5) * 0.56
      const nx = Math.sin(angle),
        nz = Math.cos(angle)
      const width = span * (0.54 + 0.46 * u(3))
      const depth = 0.78 + u(4) * 0.35
      const back = width * depth * 0.44
      const h = y(x, z)
      const rise = y(x - nx * back, z - nz * back) - h
      if (rise < width * 0.093) continue
      const left = y(x - nz * r, z + nx * r),
        right = y(x + nz * r, z - nx * r)
      const dip = clamp(((right - left) / (2 * r)) * 0.43, -0.23, 0.23)
      const head = width * clamp((rise / width) * (0.56 + u(5) * 0.42), 0.083, 0.36)
      const seat = {
        x,
        z,
        nx,
        nz,
        span: width,
        height: 0.74 + 0.31 * u(6),
        dip,
        level: h + head,
        depth,
        crest: u(8) - 0.5,
        erosion: 0.045 + 0.181 * u(9),
      }
      const convexity = clamp((2 * h - left - right) / r, -1, 1)
      const score =
        0.51 * rock + 0.36 * clamp(grade) + 0.24 * convexity + 0.25 * u(7) - (d / radius) * 0.19
      candidates.push({ seat, score })
    }
    candidates.sort((a, b) => b.score - a.score)
    let left = count
    for (const { seat } of candidates) {
      if (
        placed.some(
          (other) => Math.hypot(other.x - seat.x, other.z - seat.z) < (other.span + seat.span) * 0.49,
        )
      )
        continue
      placed.push(seat)
      if (--left === 0) break
    }
  }
  return placed
}

// The sandstone source was cut on the underside (Y=0) and rear (Z=0).
// Preserve its overhangs and bedding in front. Tuck both open edges
// below the actual adaptive triangle surface, even on a convex ridge.
export function scarpPoint(
  s: Scarp,
  u: number,
  h: number,
  v: number,
  bed: (x: number, z: number) => number,
) {
  const scale = s.span / 130
  const lateral = u * scale,
    forward = (v - 62) * scale * s.depth
  const x = s.x + s.nz * lateral + s.nx * forward,
    z = s.z - s.nx * lateral + s.nz * forward
  const floor = bed(x, z)
  // Differential erosion leaves one shoulder of the cap exposed. Lower
  // the other into the apron instead of repeating the full rectangular cut.
  const loss = s.erosion * s.span * smooth(0.16, 0.78, Math.abs(u / 130 - s.crest))
  const raw = s.level + (h - 71) * scale * s.height + lateral * s.dip - loss
  const seam = smooth(4, 26, v) * smooth(2, 23, h)
  const maximum = floor + s.span * (0.53 * seam - 0.058)
  return { x, y: Math.min(raw, maximum), z, floor }
}

// Clusters of fallen debris begin below the edge, run outward and sort
// by size. Reuse the terrain support plane used by authored boulder fields.
export function talusFan(world: World, terrain: Ground, sites: Scarp[]) {
  const debris: Boulder[] = []
  for (const s of sites) {
    const salt = world.seed ^ Math.imul(Math.floor(s.x * 10), 16777619) ^ Math.floor(s.z * 10)
    for (let i = 0; i < 214; i++) {
      const rand = (lane: number) => hash(i, lane, salt)
      const j = Math.floor(i / 24)
      const channel = hash(j, 63, salt) - 0.5
      const path = 0.027 + rand(0) ** 1.74 * (0.21 + 0.28 * hash(j, 61, salt))
      const across = channel + (rand(1) + rand(4) - 1) * (0.169 + 0.37 * path)
      const u = s.span * across,
        v = s.span * path
      const x = s.x + s.nz * u + s.nx * v,
        z = s.z - s.nx * u + s.nz * v
      const y = surfaceAt(terrain, x, z)
      if (y > s.level || Math.abs(across) > 0.64) continue
      const width =
        s.span * (0.0029 + rand(2) ** 4.6 * (0.037 + 0.084 * hash(j, 62, salt)) * (1.03 - path * 1.32))
      const height = width * (0.42 + rand(5) * 0.67)
      const { support, sink } = seat(terrain, x, z, y, width, height)
      debris.push({
        id: 'scarp/' + salt + '/' + i,
        center: [x, y - sink - height * 0.113, z],
        scale: [width, height, width * (0.54 + 0.46 * rand(6))],
        yaw: rand(7) * Math.PI * 2,
        tilt: (rand(8) - 0.5) * 0.58,
        support,
      })
    }
  }
  return debris
}
