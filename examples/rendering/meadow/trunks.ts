import { recordCount } from './boughs'
import type { Pose } from './camera'
import type { Land } from './land'
import { neighbourhood, type directory } from './horizon'

type Position = Pick<Pose, 'x' | 'z' | 'height'>
type Trunk = {
  x: number
  z: number
  floor: number
  h: number
  start: number
  c: number
  s: number
  scale: number
}
export const clearance = 0.15

// The first 64 records are the actual horizontal bark rings. Clip the
// leaning trunk to the walker's height before testing the horizontal sweep.
// Width encloses corrugation, root flare and the maximum inspector wind.
function separate(
  wood: Float32Array,
  tree: Trunk,
  eye: Position,
  ground: number,
  dx: number,
  dz: number,
) {
  const { x, z, h, floor, start, c, s, scale } = tree
  const top = ground + eye.height - floor
  const bottom = top - Math.min(1.48, eye.height)
  if (bottom > h || top < -0.1 * h - clearance) return false
  const low = (bottom - clearance) / h + 0.02,
    high = (top + clearance) / h + 0.02
  const rx = eye.x - x,
    rz = eye.z - z
  let push = 0,
    nx = 0,
    nz = 0
  for (let i = start; i < start + 64 * 8; i += 8) {
    const y0 = wood[i + 1],
      y1 = wood[i + 5]
    if (y0 > high || y1 <= y0) break
    if (y1 < low) continue
    const x0 = wood[i] * c - wood[i + 2] * s,
      z0 = wood[i] * s + wood[i + 2] * c
    const vx = wood[i + 4] * c - wood[i + 6] * s - x0,
      vz = wood[i + 4] * s + wood[i + 6] * c - z0
    const t = ((rx - x0) * vx + (rz - z0) * vz) / Math.max(1e-12, vx * vx + vz * vz)
    const along = Math.max(0, (low - y0) / (y1 - y0), Math.min(1, (high - y0) / (y1 - y0), t))
    const px = rx - x0 - along * vx,
      pz = rz - z0 - along * vz
    const d = Math.hypot(px, pz)
    const flare = y0 < 0.112 ? 1.54 : 1.18
    const radius = clearance + scale * Math.max(wood[i + 3], wood[i + 7]) * flare + 0.043 * h * y1 * y1
    if (radius - d <= push) continue
    push = radius - d
    if (d > 1e-9) {
      nx = px / d
      nz = pz / d
    } else {
      // A vertical descent can start exactly over the pith.
      const speed = Math.hypot(dx, dz)
      nx = speed ? -dx / speed : 1
      nz = speed ? -dz / speed : 0
    }
  }
  eye.x += push * nx
  eye.z += push * nz
  return push > 1e-7 ? { nx, nz } : null
}

export function walking(land: Land, wood: Float32Array, stands: ReturnType<typeof directory>) {
  return (from: Position, want: Position) => {
    const dx = want.x - from.x,
      dz = want.z - from.z,
      dh = want.height - from.height
    if ((!dx && !dz && !dh) || Math.min(from.height, want.height) > 42) return want
    const path = Math.hypot(dx, dz)
    const trunks: Trunk[] = []
    neighbourhood(stands, from.x, from.z, 5 + path, (x, z, h, type) => {
      if (Math.hypot(x - from.x, z - from.z) > 0.16 * h + clearance + path) return
      const species = Math.floor(type),
        seed = type - species
      const scale = h * (0.84 + 0.38 * ((seed * 31) % 1))
      const a = 6.283 * seed
      trunks.push({
        x,
        z,
        h,
        floor: land.height(x, z),
        start: species * recordCount * 8,
        scale,
        c: Math.cos(a) * scale,
        s: Math.sin(a) * scale,
      })
    })
    if (!trunks.length) return want
    // Smaller than the camera radius even at 42 m/s and the 100 ms
    // simulation cap. Resolve the normal while keeping tangential travel.
    const a = Math.min(42, from.height),
      b = Math.min(42, want.height)
    const steps = Math.ceil(Math.max(path, Math.abs(a - b)) / (clearance * 0.48))
    const eye = { ...from }
    let hit = false,
      vx = dx / steps,
      vz = dz / steps
    for (let i = 1; i <= steps; i++) {
      eye.x += vx
      eye.z += vz
      eye.height = a + ((b - a) * i) / steps
      for (let iteration = 0; iteration < 4; iteration++) {
        let touching = false
        for (const trunk of trunks) {
          const normal = separate(wood, trunk, eye, land.height(eye.x, eye.z), vx, vz)
          if (!normal) continue
          const inward = Math.min(0, normal.nx * vx + normal.nz * vz)
          vx -= normal.nx * inward
          vz -= normal.nz * inward
          touching = true
        }
        if (!touching) break
        hit = true
      }
    }
    return hit ? { x: eye.x, z: eye.z, height: want.height } : want
  }
}
