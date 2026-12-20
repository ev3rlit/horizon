import { add, scale, type Vec } from './math'
import type { Scene } from './scene'

// A row of cumulative selection probabilities, with end
// points 0 and 1. Only the proposal is approximate. The estimator uses
// the actual probability of the chosen rectangle and its exact geometry.
export type LightCdf = readonly number[]
export type LightTable = (p: Vec) => LightCdf
const cell = 1.75
const quantize = (x: number) => Math.max(-128, Math.min(127, Math.floor(x / cell)))
const cacheBits = 12

export function spatialLights(scene: Scene): LightTable {
  const lamps = scene.lights.map((l) => ({
    centre: add(l.corner, scale(add(l.u, l.v), 0.5)),
    normal: l.normal,
    area: l.area,
    flux: l.area * (0.2126 * l.radiance[0] + 0.7152 * l.radiance[1] + 0.0722 * l.radiance[2]),
  }))
  const n = lamps.length
  if (!n) throw new RangeError('No lights to sample')
  // Bounded per-render cache. Collisions only cause a recomputation, and
  // never mutate a row used for a complementary BSDF hit.
  const cache = new Array<{ key: number; cdf: LightCdf } | undefined>(1 << cacheBits)
  return (p: Vec) => {
    const x = quantize(p[0]),
      y = quantize(p[1]),
      z = quantize(p[2])
    const key = (x * 256 + y) * 256 + z
    const slot = Math.imul(key, 0x9e3779b1) >>> (32 - cacheBits)
    const row = cache[slot]
    if (row?.key === key) return row.cdf
    // Keep short-lived rows on the worker's bounded heap. A separate
    // ArrayBuffer on every cache miss allows external memory to accumulate.
    const cdf = new Array<number>(n + 1)
    cdf[0] = 0
    const cx = (x + 0.5) * cell,
      cy = (y + 0.5) * cell,
      cz = (z + 0.5) * cell
    let sum = 0
    for (let i = 0; i < n; i++) {
      const { centre, normal, area, flux } = lamps[i]
      const dx = cx - centre[0],
        dy = cy - centre[1],
        dz = cz - centre[2]
      const d2 = dx * dx + dy * dy + dz * dz
      const facing = dx * normal[0] + dy * normal[1] + dz * normal[2]
      // A cell may straddle the emitter plane. Soften both the cosine
      // and the inverse-square singularity over the width of the cell.
      const cosine = Math.max(0, Math.min(1, (facing + cell * 0.8) / Math.sqrt(d2 + 0.01)))
      sum += (flux * (0.04 + 0.96 * cosine)) / (d2 + area + 0.35 * cell * cell)
      cdf[i + 1] = sum
    }
    const active = sum > 0 && Number.isFinite(sum)
    // Reserve 4% for uniform selection, including lights at grazing angles.
    for (let i = 1; i < n; i++) cdf[i] = active ? 0.96 * (cdf[i] / sum) + (0.04 * i) / n : i / n
    cdf[n] = 1
    cache[slot] = { key, cdf }
    return cdf
  }
}

export function chooseLight(cdf: LightCdf, u: number) {
  let a = 0,
    b = cdf.length - 1
  while (b - a > 1) {
    const m = (a + b) >>> 1
    if (u < cdf[m]) b = m
    else a = m
  }
  return a
}
