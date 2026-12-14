import type { TerrainMesh } from './adaptive.js'
import { surfaceAt, substrateAt } from './rocks.js'
import { clamp, rad, smooth } from './time.js'
import type { World } from './world.js'

type Site = NonNullable<World['terrain']['elevation']>

// Clockwise from -Z. The first axis is the direction of travel, not the
// meteorological bearing of the source. Rotate to (-z, x) for crosswind.
export function windFrame(heading: number) {
  const a = rad(heading)
  return { x: Math.sin(a), z: -Math.cos(a) }
}

// A two-channel, linearly filterable height texture in world metres.
// Keep the local range rather than quantising the entire 32 km survey.
// This is generated off the UI thread from the exact contact triangles.
export const bedSize = 512
export const contactSpan = 128
export function sandBed(mesh: TerrainMesh, focus: readonly [number, number]) {
  const heights = new Float32Array(bedSize * bedSize)
  const step = contactSpan / bedSize
  let base = Infinity,
    top = -Infinity
  const first = 0.5 * step - contactSpan / 2
  for (let j = 0; j < bedSize; j++) {
    const z = focus[1] + first + j * step
    for (let i = 0; i < bedSize; i++) {
      const height = surfaceAt(mesh, focus[0] + first + i * step, z)
      heights[j * bedSize + i] = height
      base = Math.min(base, height)
      top = Math.max(top, height)
    }
  }
  const scale = Math.max(0.001, top - base)
  const samples = new Uint8Array(heights.length * 2)
  for (let i = 0; i < heights.length; i++) {
    const q = Math.round(65535 * clamp((heights[i] - base) / scale))
    samples[i * 2] = q >> 8
    samples[i * 2 + 1] = q & 255
  }
  return { samples, base, scale }
}

// A DEM misses the wind shadows of added dunelets and eroded outcrops.
// Within the working area trace a second horizon against actual triangles.
// Remove the uphill tangent, so a planar ramp cannot shelter itself.
export function refineWindShadow(mesh: TerrainMesh, site: Site, values: Float32Array) {
  const [cx, cz] = site.focus ?? [0, 0]
  const wind = windFrame(site.dunes!.heading)
  const p = mesh.positions
  for (let i = 0; i < values.length; i++) {
    const x = p[3 * i],
      z = p[3 * i + 2]
    const radius = Math.max(Math.abs(x - cx), Math.abs(z - cz))
    if (radius >= 480 || values[i] >= 1) continue
    const y = p[3 * i + 1]
    let tangent = 0,
      horizon = 0
    for (let d = 2; d <= 32; d *= 2) {
      const rise = (surfaceAt(mesh, x - d * wind.x, z - d * wind.z) - y) / d
      if (d === 2) tangent = Math.max(0, rise)
      else horizon = Math.max(horizon, rise)
    }
    const local = smooth(0.023, 0.215, horizon - tangent) * (1 - smooth(320, 480, radius))
    values[i] = Math.max(values[i], local)
  }
}

// Scan wind-aligned transects of the *finished triangles* once. Uniform
// metre spacing avoids over-emitting on the dense side of an RTIN seam.
// The brush is fixed to the authored focus, never recentered on the camera.
export const plumeStride = 8
export const plumeLimit = 4096
export const plumeRadius = 320
export function crestSources(mesh: TerrainMesh, site: Site, seed: number) {
  const dunes = site.dunes!
  const wind = windFrame(dunes.heading)
  const [cx, cz] = site.focus ?? [0, 0]
  const level = dunes.playaLevel
  const rows = new Float32Array(plumeLimit * plumeStride)
  let seen = 0
  // Local generator. Reservoir sampling keeps a bounded, reproducible
  // subset even when an artist applies the brush to very broken terrain.
  let state = (seed ^ 0x9e3779b9) >>> 0
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const pitch = 2
  const n = plumeRadius / pitch
  const profile = new Float64Array(2 * n + 1)
  const taps = 5
  for (let line = -n; line < n; line++) {
    const v = (line + 0.2 + 0.6 * random()) * pitch
    const ox = cx - wind.z * v,
      oz = cz + wind.x * v
    const bed = (u: number) => surfaceAt(mesh, ox + u * wind.x, oz + u * wind.z)
    for (let i = 0; i <= 2 * n; i++) profile[i] = bed((i - n) * pitch)
    for (let i = taps; i <= 2 * n - taps; i++) {
      const y = profile[i]
      if (y <= profile[i - 1] || y < profile[i + 1]) continue
      const up = (y - profile[i - taps]) / (pitch * taps),
        down = (y - profile[i + taps]) / (pitch * taps)
      if (up <= 0.012 || down <= 0.012) continue
      const offset =
        (0.5 * (profile[i - 1] - profile[i + 1])) / (profile[i - 1] + profile[i + 1] - 2 * y)
      const u = (i - n + offset) * pitch
      const fade = 1 - smooth(plumeRadius * 0.7, plumeRadius - 12, Math.hypot(u, v))
      const exposed =
        smooth(0.012, 0.13, Math.min(up, down)) * (1 - smooth(0.52, 0.78, Math.max(up, down)))
      const supply = level === undefined ? 1 : smooth(level - 5, level + 19, y)
      const grains = mesh.piedmont ? substrateAt(mesh, ox + wind.x * u, oz + wind.z * u)!.sand : 1
      const weight = fade * exposed * supply * grains
      if (weight < 0.01) continue
      const slot = seen < plumeLimit ? seen : Math.floor(random() * (seen + 1))
      seen++
      if (slot >= plumeLimit) continue
      const height = bed(u)
      const distance = 6 + random() * 7
      // Both signs are stored so a live gust can reverse without a rebuild.
      const fall = (sign: number) => clamp(height - bed(u + sign * distance), -2, 0.38 * distance)
      rows.set(
        [ox + wind.x * u, height, oz + wind.z * u, weight, fall(1), fall(-1), distance, random()],
        slot * plumeStride,
      )
    }
  }
  return rows.slice(0, Math.min(seen, plumeLimit) * plumeStride)
}
