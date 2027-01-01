/** Physical observation adapters. Source validity and linear units are preserved until reduction. */
import { observationMath as math, spatialGrid } from '../engine'
import type { readLayers } from '../lighting/layers'
import { over, type Optical } from './statistics'
import { occupancy, occupied, unknown, unavailable, type Block } from './voxel'
export { compareCoverage, reobserve } from './comparison'

/** Unknown and unavailable cells both bound occupancy, but only the latter demand a page read. */
export function volume(b: Block) {
  const counts = occupancy(b)
  const known = counts.empty + counts.occupied,
    total = b.states.length
  const mask = Uint8Array.from(b.states, (v) => Number(v === occupied || v === 0))
  const [width, height] = b.size,
    step = b.cellM
  const shape = { width, height: total / width, mask, weight: new Float64Array(total).fill(step ** 3) }
  const density = b.hasDensity ? math.moments({ ...shape, values: b.density }) : null
  let jumps = 0,
    pairs = 0,
    boundaryArea = 0
  for (let i = 0; i < total; i++) {
    if (!mask[i]) continue
    for (const [axis, d] of [1, width, width * height].entries()) {
      const j = i + d
      if ((Math.floor(i / d) % b.size[axis]) + 1 === b.size[axis] || !mask[j]) continue
      if (b.states[i] !== b.states[j]) boundaryArea += step * step
      if (b.hasDensity) {
        pairs++
        jumps += Math.abs(b.density[i] - b.density[j]) / step
      }
    }
  }
  function slice(z: number) {
    if (!Number.isInteger(z) || z < 0 || z >= b.size[2]) throw RangeError('slice.index')
    const start = width * height * z,
      end = start + width * height
    const states = b.states.subarray(start, end)
    return spatialGrid({
      width,
      height,
      origin: [b.origin[0], b.origin[1]],
      step: [step, step],
      axes: ['x', 'y'],
      validity: Uint8Array.from(states, (w) => (w === unknown ? 2 : w === unavailable ? 3 : 1)),
      weights: new Float64Array(states.length).fill(step ** 3),
      measure: 'volume',
      values: Uint8Array.from(states, (w) => Number(w === occupied)),
      unit: 'normalized',
      quantity: 'ratio',
      role: 'occupancy',
      datum: 'z=' + String(b.origin[2] + (z + 0.5) * step),
    })
  }
  return {
    counts,
    knownFraction: known ? counts.occupied / known : null,
    bounds: [counts.occupied / total, (counts.occupied + total - known) / total] as const,
    density,
    boundaryArea,
    meanJump: pairs ? jumps / pairs : null,
    slice,
  }
}
type Direction = readonly [number, number, number]
export type OpticalRay = {
  direction?: Direction
  solidAngle: number
  segments: readonly Optical[]
  shadow?: number
}
/** Integrate ordered optical intervals before accumulating different directions. */
export function radiance(rays: readonly OpticalRay[], unit: 'radiance' | 'display') {
  if (unit !== 'radiance' || rays.some((ray) => !ray.direction))
    return { state: 'need', reason: 'linearDirection' } as const
  const samples = rays.map((r) => {
    const n = Math.hypot(...r.direction!)
    if (
      !Number.isFinite(n) ||
      Math.abs(n - 1) > 1e-8 ||
      !(r.solidAngle > 0 && Number.isFinite(r.solidAngle)) ||
      (r.shadow !== undefined && !(r.shadow >= 0 && r.shadow <= 1))
    )
      throw RangeError('ray.quantity')
    return { ...over(r.segments), weight: r.solidAngle, direction: r.direction!, shadow: r.shadow }
  })
  if (!samples.length) return { state: 'need', reason: 'rays' } as const
  const energy = samples.reduce((v, s) => v + s.weight * s.light, 0)
  const solidAngle = samples.reduce((v, s) => v + s.weight, 0)
  const direction = energy
    ? [0, 1, 2].map((i) => samples.reduce((v, s) => v + s.direction[i] * s.light * s.weight, 0) / energy)
    : null
  const weights = samples.map((s) => s.weight)
  const shadow = samples.every((s) => s.shadow !== undefined)
    ? math.moments({
        values: samples.map((s) => s.shadow!),
        weight: weights,
        width: samples.length,
        height: 1,
      })
    : null
  const source = spatialGrid({
    width: samples.length,
    height: 1,
    unit: 'radiance',
    quantity: 'radiance',
    role: 'preExposure',
    measure: 'solidAngle',
    axisUnit: 'index',
    weights,
    values: samples.map((s) => s.light),
  })
  return { state: 'ok', samples, energy, solidAngle, direction, shadow, source } as const
}
type Layers = Awaited<ReturnType<typeof readLayers>>
/** Surface-only film diagnostics. Closure is meaningful only for independent direct layers. */
export function illumination(
  film: Layers,
  options: {
    width: number
    height: number
    surface: Uint8Array
    linear: boolean
    independent: boolean
    lights: number
    volume: number
  },
) {
  if (!options.linear) return { state: 'need', reason: 'linear' } as const
  const { width, height, surface: mask, lights, volume } = options
  const n = width * height
  if (
    !Number.isSafeInteger(lights) ||
    lights < 0 ||
    !(volume > 0 && Number.isFinite(volume)) ||
    [film.total, film.emission, film.direct, film.indirect].some((x) => x.length !== n * 3)
  )
    throw RangeError('film.shape')
  const values = new Float64Array(n),
    chromaticity: (number[] | null)[] = []
  let residual = 0,
    low = Infinity,
    high = 0
  for (let i = 0; i < n; i++) {
    if (!mask[i]) {
      chromaticity.push(null)
      continue
    }
    const rgb = film.total.subarray(3 * i, 3 * i + 3)
    for (let j = 3 * i; j < 3 * i + 3; j++) {
      if (
        ![film.total[j], film.emission[j], film.direct[j], film.indirect[j]].every(
          (v) => Number.isFinite(v) && v >= 0,
        )
      )
        throw RangeError('film.energy')
      residual = Math.max(
        residual,
        Math.abs(film.total[j] - film.direct[j] - film.indirect[j] - film.emission[j]),
      )
    }
    const sum = rgb[0] + rgb[1] + rgb[2]
    chromaticity.push(sum ? Array.from(rgb, (x) => x / sum) : null)
    values[i] = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    if (values[i] > 0) low = Math.min(low, values[i])
    high = Math.max(high, values[i])
  }
  const g = { width, height, values, mask }
  const luminance = math.moments(g)
  return {
    state: 'ok',
    luminance,
    chromaticity,
    dynamicRange: high ? high / low : null,
    lightDensity: lights / volume,
    variation: math.moments(math.gradient(g).magnitude),
    closure: options.independent && luminance.count ? residual : null,
  } as const
}
