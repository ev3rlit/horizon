import { fail } from '../../ir/fault'
import { rank, stableHash, unit, type UV, type RGB } from './sampling'

export type MaskTexel = Readonly<{ alpha: number; linear: RGB; depth: number }>
export type Area = Readonly<{
  mass: number
  covered: number
  integral: RGB
  near: number
  far: number
  full: boolean
}>
export type Level = Readonly<{ width: number; height: number; data: readonly Area[] }>

function area(
  mass: number,
  covered: number,
  integral: RGB,
  near: number,
  far: number,
  full: boolean,
): Area {
  return {
    mass,
    covered,
    integral,
    near: covered ? near : 0,
    far: covered ? far : 0,
    full: mass > 0 && full,
  }
}

/** Raw opacity and measured projected area have different units. Apply the threshold exactly once. */
export function measure(texel: MaskTexel, mode: { cutoff: number } | 'area', weight = 1): Area {
  const a = unit(texel.alpha, 'alpha')
  const q = mode === 'area' ? a : Number(a >= unit(mode.cutoff, 'cutoff'))
  if (!(
    weight >= 0 &&
    Number.isFinite(weight) &&
    texel.depth >= 0 &&
    Number.isFinite(texel.depth) &&
    texel.linear.every(Number.isFinite)
  ))
    fail('farArea', ['surface', 'mask'], 'Invalid depth, source radiance or weight.')
  const m = weight * q,
    [r, g, b] = texel.linear
  return area(weight, m, [r * m, g * m, b * m], texel.depth, texel.depth, q === 1)
}

export function areaMip(children: readonly Area[]): Area {
  let mass = 0,
    covered = 0,
    r = 0,
    g = 0,
    b = 0,
    near = Infinity,
    far = 0,
    full = true
  for (const t of children) {
    mass += t.mass
    covered += t.covered
    r += t.integral[0]
    g += t.integral[1]
    b += t.integral[2]
    if (t.covered > 0) {
      near = Math.min(near, t.near)
      far = Math.max(far, t.far)
    }
    if (t.mass > 0 && !t.full) full = false
  }
  return area(mass, covered, [r, g, b], near, far, full)
}

/** A footprint cuts through an odd texture's edge texels. Integrate actual source overlaps
 * rather than repeatedly diffusing those edges at every coarser level. */
export function maskPyramid(
  width: number,
  height: number,
  input: readonly MaskTexel[],
  mode: { cutoff: number } | 'area',
) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    input.length !== width * height
  )
    fail('farExtent', ['surface', 'mask'], 'Texel count must match a positive rectangular grid.')
  const levels: Level[] = [{ width, height, data: input.map((t) => measure(t, mode)) }]
  let w = width,
    h = height
  while (w > 1 || h > 1) {
    w = Math.max(1, Math.floor(w / 2))
    h = Math.max(1, Math.floor(h / 2))
    const data: Area[] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const x0 = (x * width) / w,
          x1 = ((x + 1) * width) / w,
          y0 = (y * height) / h,
          y1 = ((y + 1) * height) / h
        let mass = 0,
          covered = 0,
          r = 0,
          g = 0,
          b = 0,
          near = Infinity,
          far = 0,
          full = true
        for (let iy = Math.floor(y0); iy < y1; iy++)
          for (let ix = Math.floor(x0); ix < x1; ix++) {
            const t = levels[0].data[iy * width + ix]
            const weight =
              (Math.min(ix + 1, x1) - Math.max(ix, x0)) * (Math.min(iy + 1, y1) - Math.max(iy, y0))
            mass += weight
            covered += weight * t.covered
            r += t.integral[0] * weight
            g += t.integral[1] * weight
            b += t.integral[2] * weight
            if (t.covered > 0) {
              near = Math.min(near, t.near)
              far = Math.max(far, t.far)
            }
            if (!t.full) full = false
          }
        data.push(area(mass, covered, [r, g, b], near, far, full))
      }
    levels.push({ width: w, height: h, data })
  }
  return levels
}

export type Test =
  | { mode: 'stochastic'; pixel: UV; phase: number; seed: number }
  | { mode: 'hashed'; uv: UV; width: number; seed: number }
  | { mode: 'fixed'; u: number }
/** Returns evidence, not a synthesized depth. A real hit needs the corresponding ray's depth. */
export function coverage(t: Area, policy: Test) {
  const u =
    policy.mode === 'fixed'
      ? unit(policy.u, 'threshold')
      : policy.mode === 'hashed'
        ? stableHash(policy.uv, policy.width, policy.seed)
        : rank(policy.pixel, policy.phase, policy.seed)
  if (u === 1) fail('farSample', ['surface', 'sample'], 'Threshold must be less than one.')
  const q = t.mass ? t.covered / t.mass : 0
  const [r, g, b] = t.integral
  const conditionalRGB: RGB = t.covered ? [r / t.covered, g / t.covered, b / t.covered] : [0, 0, 0]
  return {
    known: t.mass > 0,
    hit: u < q,
    occupancy: q,
    conditionalRGB,
    depthRange: [t.near, t.far] as const,
    fullyOpaque: t.full,
  }
}

/** Find the closest achievable threshold under tied alpha values. A single texel cannot encode 30%. */
export function thresholdMip(alpha: readonly number[], target: number, cutoff: number) {
  unit(target, 'target')
  unit(cutoff, 'cutoff')
  if (!alpha.length) fail('farExtent', ['surface', 'alpha'], 'Empty threshold mip.')
  const ordered = alpha.map((a) => unit(a, 'alpha')).sort((a, b) => b - a)
  let gain = 0,
    actual = cutoff === 0 ? 1 : 0
  for (let i = 0; i < ordered.length;) {
    const a = ordered[i]
    if (a === 0 || cutoff === 0) break
    while (ordered[i] === a) i++
    const q = i / ordered.length
    if (Math.abs(q - target) < Math.abs(actual - target)) {
      gain = cutoff / a
      if (gain * a < cutoff) gain *= 1 + Number.EPSILON
      actual = q
    }
  }
  return { gain, actual, maxAreaError: Math.abs(actual - target) }
}

/** Explicit MSAA comparison only. Color, depth and motion must use this same sample mask. */
export function sampleMask(q: number, samples: number) {
  if (![2, 4, 8, 16, 32].includes(samples))
    fail('farSamples', ['surface', 'msaa'], 'A multisampled target is required.')
  return (2 ** Math.round(unit(q, 'area') * samples) - 1) >>> 0
}

type Rect = readonly [number, number, number, number]
/** Clip projected bounds and integrate their union; overlapping descendants are not counted twice. */
export function support(bounds: readonly Rect[], viewport: Rect) {
  const clipped: Rect[] = []
  for (const [x0, y0, x1, y1] of bounds) {
    const a = Math.max(x0, viewport[0]),
      b = Math.max(y0, viewport[1]),
      c = Math.min(x1, viewport[2]),
      d = Math.min(y1, viewport[3])
    if (a < c && b < d) clipped.push([a, b, c, d])
  }
  const cuts = [...new Set(clipped.flatMap((r) => [r[0], r[2]]))].sort((a, b) => a - b)
  const sorted = clipped.sort((a, b) => a[1] - b[1])
  let visibleArea = 0
  for (let i = 1; i < cuts.length; i++) {
    let bottom = -Infinity
    for (const [left, top, right, end] of sorted) {
      if (left >= cuts[i] || right <= cuts[i - 1]) continue
      visibleArea += (cuts[i] - cuts[i - 1]) * Math.max(0, end - Math.max(top, bottom))
      bottom = Math.max(bottom, end)
    }
  }
  return { visibleArea, protectedEdges: clipped }
}
