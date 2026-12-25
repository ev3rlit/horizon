import { surfaceAt } from './rocks.js'
import type { GrassSite } from './sward.js'
import type { Vec3 } from './world.js'

// These are independent of the density of blades. Tile borders are integer
// multiples of a power-of-two spacing, shared exactly at any camera origin.
export const turfGrid = {
  steps: 64,
  span: 4,
  near: 14,
  far: 27,
  fibres: 9,
  layers: 9,
  shoots: 1.56,
  fineSpan: 0.5,
} as const
export const turfCount = (turfGrid.steps + 1) ** 2
export function turfBuffers() {
  return { positions: new Float32Array(turfCount * 3), habitat: new Float32Array(turfCount) }
}
export function turfIndices() {
  const { steps } = turfGrid
  const indices = new Uint16Array(steps * steps * 6)
  for (let z = 0, i = 0; z < steps; z++)
    for (let x = 0; x < steps; x++) {
      const a = z * (steps + 1) + x,
        b = a + steps + 1
      indices[i++] = a
      indices[i++] = b
      indices[i++] = a + 1
      indices[i++] = a + 1
      indices[i++] = b
      indices[i++] = b + 1
    }
  return indices
}

// A scan normally stays on its current triangle for several vertices. Cache
// its plane and the interpolated habitat so that looking up a *new* triangle
// is the only operation that descends the adaptive mesh.
export function bedSampler({ terrain, potential }: GrassSite) {
  const p = terrain.positions,
    ids: Vec3 = [0, 0, 0]
  let ax = 0,
    az = 0,
    ux = 0,
    uz = 0,
    vx = 0,
    vz = 0
  let y0 = 0,
    yu = 0,
    yv = 0,
    h0 = 0,
    hu = 0,
    hv = 0
  const result = { height: 0, habitat: 0, dx: 0, dz: 0 }
  let first = true
  function locate(x: number, z: number) {
    surfaceAt(terrain, x, z, ids)
    const [a, b, c] = ids
    ax = p[3 * a]
    az = p[3 * a + 2]
    const dx = p[3 * b] - ax,
      dz = p[3 * b + 2] - az,
      ex = p[3 * c] - ax,
      ez = p[3 * c + 2] - az
    const det = dx * ez - ex * dz
    ux = ez / det
    uz = -ex / det
    vx = -dz / det
    vz = dx / det
    y0 = p[3 * a + 1]
    yu = p[3 * b + 1] - y0
    yv = p[3 * c + 1] - y0
    h0 = potential[a]
    hu = potential[b] - h0
    hv = potential[c] - h0
    result.dx = yu * ux + yv * vx
    result.dz = yu * uz + yv * vz
    first = false
  }
  return (x: number, z: number) => {
    let u = ux * (x - ax) + uz * (z - az),
      v = vx * (x - ax) + vz * (z - az)
    if (first || u < 0 || v < 0 || u + v > 1) {
      locate(x, z)
      u = ux * (x - ax) + uz * (z - az)
      v = vx * (x - ax) + vz * (z - az)
    }
    result.height = y0 + yu * u + yv * v
    result.habitat = h0 + hu * u + hv * v
    return result
  }
}
export function fillTurfTile(
  site: GrassSite,
  tx: number,
  tz: number,
  buffer: ReturnType<typeof turfBuffers>,
  span: number = turfGrid.span,
) {
  const { steps } = turfGrid
  const { positions, habitat } = buffer
  let lo = Infinity,
    hi = -Infinity,
    maxHabitat = 0
  const sample = bedSampler(site)
  for (let j = 0, k = 0; j <= steps; j++)
    for (let i = 0; i <= steps; i++, k++) {
      const x = (tx * steps + i) * (span / steps),
        z = (tz * steps + j) * (span / steps)
      const { height, habitat: fit } = sample(x, z)
      positions[3 * k] = x
      positions[3 * k + 1] = height
      positions[3 * k + 2] = z
      habitat[k] = fit
      lo = Math.min(lo, height)
      hi = Math.max(hi, height)
      maxHabitat = Math.max(maxHabitat, fit)
    }
  return { lo, hi, populated: hi > site.level + 0.12 && maxHabitat > 0.04 }
}
