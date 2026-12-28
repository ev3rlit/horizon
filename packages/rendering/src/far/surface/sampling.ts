import { fail } from '../../ir/fault'

export type RGB = readonly [red: number, green: number, blue: number]
export type UV = readonly [number, number]

export function unit(value: number, name: string) {
  if (!(value >= 0 && value <= 1)) fail('farRange', ['surface', name], 'Expected a fraction.', { value })
  return value
}

function uniform(value: number) {
  if (unit(value, 'sample') === 1)
    fail('farSample', ['surface', 'sample'], 'Samples exclude the right endpoint.')
  return value
}

// 32-bit arithmetic shared with far_mix. Only the low 24 bits are converted to float.
function mix(a: number) {
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d)
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
  return (a ^ (a >>> 16)) >>> 0
}
/**
 * Hash integer world cells and a seed into a deterministic sample in [0, 1) for instance placement.
 * Floor coordinates first, especially below zero, since CPU coercion truncates and shader `far_white` floors.
 * @param seed - Use the same unsigned 32-bit seed across frames and a distinct seed per placement axis.
 * @returns The low 24 bits of the hash divided by 2^24.
 */
export function white(x: number, y: number, seed: number) {
  return (mix(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ seed) & 0xffffff) / 16777216
}

/** Each quad owns the four leading digits in a parent-dependent order.
 * Rank digits are recoverable from coarse to fine without storing a lookup table.
 * Temporal bit reversal visits all 64 high bins at each point. */
function rankIndex(x: number, y: number, phase: number, seed: number) {
  x = x & 127
  y = y & 127
  let result = 0
  for (let i = 0; i < 7; i++) {
    const order = mix(seed ^ (x >> 1) ^ ((y >> 1) << 7) ^ (i << 14))
    const quad = ((x ^ y) & 1) * 2 + (y & 1)
    const step = ((phase & 1) << 1) | ((phase >> 1) & 1)
    result = (result << 2) | ((quad ^ order ^ step) & 3)
    phase >>>= 2
    x >>= 1
    y >>= 1
  }
  return result
}

export function rank(pixel: UV, phase: number, seed: number, dimension = 0) {
  return (
    (rankIndex(Math.floor(pixel[0]), Math.floor(pixel[1]), phase & 63, seed ^ mix(dimension)) + 0.5) /
    16384
  )
}

export function rankVolume(seed: number) {
  const data = new Uint16Array(128 * 128 * 64)
  for (let i = 0; i < data.length; i++) data[i] = rankIndex(i & 127, (i >> 7) & 127, i >> 14, seed)
  return { generation: 'rank.v1', seed, data } as const
}

/** Mix adjacent scale decisions, not their thresholds. uv is a stable material coordinate. */
export function stableHash(uv: UV, width: number, seed: number) {
  if (!Number.isFinite(width) || width <= 0)
    fail('farWidth', ['surface', 'width'], 'Expected a positive footprint.')
  const lod = Math.log2(width)
  const base = Math.floor(lod)
  const choice = white(
    Math.floor(uv[0] / 2 ** (base + 1)),
    Math.floor(uv[1] / 2 ** (base + 1)),
    seed ^ 0x63d83595,
  )
  const level = base + Number(choice < lod - base)
  return white(Math.floor(uv[0] / 2 ** level), Math.floor(uv[1] / 2 ** level), seed ^ mix(level))
}

export type Measure = 'mass' | 'solidAngle'
export type Event = Readonly<{ index: number; pdf: number; measure: Measure }>
export type Distribution = Readonly<{
  cdf: readonly number[]
  weights: readonly number[]
  total: number
}>
/** A null distribution explicitly requests full evaluation. */
export function distribution(weights: readonly number[]): Distribution | null {
  let total = 0
  const cdf = weights.map((w) => {
    if (w < 0 || !Number.isFinite(w))
      fail('farWeight', ['surface', 'weights'], 'Expected nonnegative finite weights.')
    const last = total
    total += w
    if ((w && total === last) || !Number.isFinite(total))
      fail('farWeight', ['surface', 'weights'], 'Unrepresentable probability.')
    return total
  })
  return total > 0 ? { cdf, weights: [...weights], total } : null
}

export function pick(dist: Distribution, u: number): Event {
  const target = uniform(u) * dist.total
  let lo = 0,
    hi = dist.cdf.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (target < dist.cdf[mid]) hi = mid
    else lo = mid + 1
  }
  return { index: lo, pdf: dist.weights[lo] / dist.total, measure: 'mass' }
}

/** Incident radiance already includes visibility. The BRDF argument is required per steradian. */
export function estimate(
  event: Event,
  incident: RGB,
  surface?: Readonly<{ brdf: RGB; cosine: number }>,
) {
  if (!(event.pdf > 0 && Number.isFinite(event.pdf)) || (event.measure === 'mass') !== !surface)
    fail('farMeasure', ['surface', 'pdf'], 'The estimator requires a positive PDF in the same measure.')
  const channel = (i: number) =>
    (incident[i] * (surface ? surface.brdf[i] * unit(surface.cosine, 'cosine') : 1)) / event.pdf
  const value: RGB = [channel(0), channel(1), channel(2)]
  const second: RGB = [value[0] ** 2, value[1] ** 2, value[2] ** 2]
  return { value, second }
}

/** Use absolute tap weights for drawing and recover signed kernel coefficients afterward. */
export function sampleTap(weights: readonly number[], read: (index: number) => RGB, u: number) {
  const dist = distribution(weights.map(Math.abs))
  if (!dist) fail('farKernel', ['surface', 'kernel'], 'A filter kernel must have a nonzero tap.')
  const event = pick(dist, u),
    [r, g, b] = read(event.index),
    w = weights[event.index]
  return { ...event, ...estimate(event, [r * w, g * w, b * w]) }
}

/** A missing conservative weight keeps the light eligible, a zero requires proof of darkness. */
export function sampleLights(
  lights: readonly { bound?: number; dark?: boolean }[],
  read: (i: number) => RGB,
  u: number,
) {
  const dist = distribution(lights.map((l) => (l.dark ? 0 : (l.bound ?? 1))))
  if (!dist || lights.some((l) => l.bound === 0 && !l.dark)) {
    const value: [number, number, number] = [0, 0, 0]
    lights.forEach((_, i) => {
      const sample = read(i)
      for (let c = 0; c < 3; c++) value[c] += sample[c]
    })
    return { kind: 'all', value } as const
  }
  const event = pick(dist, u)
  return { kind: 'sample', ...event, ...estimate(event, read(event.index)) } as const
}
