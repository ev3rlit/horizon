import type { World } from './world.js'
import type { Ground } from './adaptive.js'
import { type Boulder, seat, surfaceAt, substrateAt } from './rocks.js'
import { trailField } from './trail.js'
import { hash, noise } from './terrain.js'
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
  if (world.terrain.ledges) return outcrops(world, terrain, world.terrain.ledges)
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
  rim?: number,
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
  let seam: number
  if (rim === undefined) seam = smooth(4, 26, v) * smooth(2, 23, h)
  else if (rim === 255 || !rim) seam = rim / 255
  else {
    // Vary the depth of the cut along the cliff's strike. The shift
    // vanishes at both ends, remains monotone across the seam and keeps
    // XZ affine for the shared picking index.
    const t = rim / 255
    const key = Math.floor(s.x * 10) ^ Math.imul(Math.floor(s.z * 10), 1664525)
    const joint = noise(u * 0.126, v * 0.034, key) * 2 - 1
    seam = smooth(0, 1, t + t * (1 - t) * joint * 0.84)
  }
  const maximum = floor + s.span * (0.53 * seam - 0.058)
  return { x, y: Math.min(raw, maximum), z, floor, drop: Math.max(0, raw - maximum) }
}

// Clusters of fallen debris begin below the edge, run outward and sort
// by size. Reuse the terrain support plane used by authored boulder fields.
export function talusFan(world: World, terrain: Ground, sites: Scarp[]) {
  const debris: Boulder[] = []
  const ledges = !!world.terrain.ledges
  const seed = world.terrain.ledges?.seed ?? world.seed
  const track = world.terrain.elevation?.trail
  const trail = ledges && track ? trailField(track) : undefined
  for (const s of sites) {
    const salt = seed ^ Math.imul(Math.floor(s.x * 10), 16777619) ^ Math.floor(s.z * 10)
    const count = ledges ? 68 : 214
    const rear = world.terrain.ledges?.face === 'ledge' ? 24 : 0
    for (let i = 0; i < count + rear; i++) {
      const rand = (lane: number) => hash(i, lane, salt)
      const j = Math.floor(i / 24)
      const channel = hash(j, 63, salt) - 0.5
      const path = 0.027 + rand(0) ** 1.74 * (0.21 + 0.28 * hash(j, 61, salt))
      // Where a vertical wall stands above the uphill bank, partly
      // embedded blocks flank the cut. Four short groups share a joint
      // direction. Skip the groups where the bank already meets the cap.
      const back = i >= count
      const group = Math.floor((i - count) / 6)
      const cap = back && (i - count) % 6 === 0
      const across = back
        ? (group + 0.5) * 0.215 - 0.43 + (rand(1) - 0.5) * (cap ? 0.078 : 0.21)
        : channel + (rand(1) + rand(4) - 1) * (0.169 + 0.37 * path)
      const u = s.span * across,
        v = back
          ? -s.span * s.depth * (cap ? 0.209 + rand(0) * 0.047 : 0.233 + rand(0) * 0.126)
          : s.span * path
      const x = s.x + s.nz * u + s.nx * v,
        z = s.z - s.nx * u + s.nz * v
      const y = surfaceAt(terrain, x, z)
      if (y > s.level || Math.abs(across) > 0.64) continue
      const gap = s.level + s.dip * u - y
      if (back && gap < s.span * 0.055) continue
      const width = back
        ? Math.min(s.span, gap * 7.5) * (cap ? 0.175 + 0.156 * rand(2) : 0.011 + 0.113 * rand(2) ** 2.1)
        : s.span * (0.0029 + rand(2) ** 4.6 * (0.037 + 0.084 * hash(j, 62, salt)) * (1.03 - path * 1.32))
      if (ledges && (width < 0.052 || y <= (world.water?.level ?? -Infinity))) continue
      if (trail && trail.distance(x, z, trail.width + width) < trail.width + width) continue
      const height = width * (cap ? 0.86 + rand(5) * 0.38 : 0.42 + rand(5) * 0.67)
      const { support, sink } = seat(terrain, x, z, y, width, height)
      debris.push({
        id: 'scarp/' + salt + '/' + i,
        center: [x, y - sink - height * 0.113, z],
        scale: [width, height, width * (0.54 + 0.46 * rand(6))],
        yaw: cap ? Math.atan2(s.nx, s.nz) + (rand(7) - 0.5) * 0.84 : rand(7) * Math.PI * 2,
        tilt: (rand(8) - 0.5) * 0.58,
        support,
      })
    }
  }
  return debris
}

// The Icelandic scans have very different aspect ratios. The low lava
// shelf can emerge through a gently sloping bank. The cut vertical face
// needs a supporting hillside. A camera never influences this survey.
function outcrops(world: World, terrain: Ground, request: NonNullable<World['terrain']['ledges']>) {
  const vertical = request.face !== 'crag'
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  const path = world.terrain.elevation?.trail
  const trail = path && trailField(path)
  const sea = world.water?.level ?? -Infinity
  const placed: Scarp[] = []
  for (const {
    center: [cx, cz],
    radius,
    span,
    count,
  } of request.fields) {
    const salt =
      (request.seed ?? world.seed) ^ Math.imul(Math.floor(cx * 10), 31337) ^ Math.floor(cz * 10)
    const candidates: { seat: Scarp; score: number }[] = []
    for (let i = 0; i < 144; i++) {
      const u = (lane: number) => hash(i, lane, salt)
      const a = u(0) * 2 * Math.PI,
        r = Math.sqrt(u(1)) * radius
      const x = cx + Math.sin(a) * r,
        z = cz + Math.cos(a) * r
      const width = span * (0.63 + u(2) * 0.37)
      if (Math.max(Math.abs(x), Math.abs(z)) + width >= 16000) continue
      const reach = width * 0.59 + (trail?.width ?? 0)
      if (trail && trail.distance(x, z, reach) < reach) continue
      const y = bed(x, z)
      if (y < sea + 0.025 * width) continue
      const probe = width * 0.222
      const dx = bed(x - probe, z) - bed(x + probe, z),
        dz = bed(x, z - probe) - bed(x, z + probe)
      const grade = Math.hypot(dx, dz) / (2 * probe)
      if (grade < (vertical ? 0.145 : 0.039) || grade > (vertical ? 1.26 : 0.84)) continue
      const aspect = Math.atan2(dx, dz) + (u(3) - 0.5) * 0.46
      const nx = Math.sin(aspect),
        nz = Math.cos(aspect)
      const rise = (bed(x - nx * probe, z - nz * probe) - y) / probe
      if (rise < (vertical ? 0.103 : 0.026)) continue
      const l = bed(x - nz * probe, z + nx * probe),
        h = bed(x + nz * probe, z - nx * probe)
      const cross = (h - l) / (2 * probe)
      const convexity = (2 * y - h - l) / probe
      if (Math.abs(cross) > 0.44 || convexity < -0.5) continue
      const level =
        y +
        width *
          (vertical
            ? clamp(rise * 0.27 + 0.085 + u(4) * 0.095, 0.14, 0.335)
            : clamp(rise * 0.108 + 0.044 + u(4) * 0.042, 0.047, 0.132))
      const seat = {
        x,
        z,
        nx,
        nz,
        span: width,
        level,
        dip: clamp(cross * 0.77, -0.26, 0.26),
        depth: 0.86 + 0.32 * u(5),
        height: 0.89 + 0.28 * u(6),
        crest: u(7) - 0.5,
        erosion: (vertical ? 0.085 : 0.032) * (0.44 + u(8)),
      }
      const score =
        0.37 * Math.min(grade, 0.55) +
        0.32 * clamp(convexity, -0.4, 0.52) +
        0.21 * u(9) -
        (0.24 * r) / radius
      candidates.push({ seat, score })
    }
    candidates.sort((a, b) => b.score - a.score)
    let remaining = count
    for (const { seat } of candidates) {
      if (placed.some((s) => Math.hypot(seat.x - s.x, seat.z - s.z) < (seat.span + s.span) * 0.49))
        continue
      placed.push(seat)
      if (--remaining === 0) break
    }
  }
  return placed
}

// Map metres from either Icelandic FBX to the sandstone chart used by
// scarpPoint and cliffTop. This is a positive uniform scale + translation.
// Both the draw mesh and the picking oracle see the same orientation,
// open-boundary weights and heights, including on an overhang.
export function scarpChart(metres: Float32Array) {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    back = Infinity,
    front = -Infinity
  for (let i = 0; i < metres.length; i += 3) {
    left = Math.min(left, metres[i])
    right = Math.max(right, metres[i])
    top = Math.max(top, metres[i + 1])
    back = Math.min(back, metres[i + 2])
    front = Math.max(front, metres[i + 2])
  }
  const scale = 130 / (right - left)
  const p = new Float32Array(metres.length)
  for (let i = 0; i < metres.length; i += 3) {
    p[i] = (metres[i] - (left + right) / 2) * scale
    p[i + 1] = (metres[i + 1] - top) * scale + 71
    p[i + 2] = (metres[i + 2] - (back + front) / 2) * scale + 62
  }
  return p
}
