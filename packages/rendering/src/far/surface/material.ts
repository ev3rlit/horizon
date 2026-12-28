import { fail } from '../../ir/fault'
import { unit, type RGB, type UV } from './sampling'

type Vec = readonly [number, number, number]
const clamp = (t: number) => Math.max(0, Math.min(1, t))
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const normalize = (v: Vec): Vec => {
  const d = Math.hypot(...v)
  if (!(d > 0 && Number.isFinite(d)))
    fail('farBasis', ['surface', 'direction'], 'Expected a nonzero direction.')
  return [v[0] / d, v[1] / d, v[2] / d]
}
type Symmetric = readonly [xx: number, xy: number, yy: number]
export type Moments = Readonly<{ mass: number; sum: UV; outer: Symmetric }>

/** Project each micro normal into the same oriented basis *before* reducing. Back-facing or
 * grazing samples belong to another lobe; never clamp them to a steep but unrelated slope. */
export function detailNormal(normal: Vec, basis: readonly [Vec, Vec, Vec], scale: UV = [1, 1]): UV {
  const z = dot(basis[2], normal)
  if (!(z > 1e-6 && scale[0] !== 0 && scale[1] !== 0))
    fail('farBasis', ['surface', 'slope'], 'Split this normal into another direction bin.')
  return [-dot(basis[0], normal) / (z * scale[0]), -dot(basis[1], normal) / (z * scale[1])]
}

export function slopeMoments([x, y]: UV, mass = 1): Moments {
  if (![x, y, mass].every(Number.isFinite) || mass < 0)
    fail('farMoments', ['surface', 'slope'], 'Invalid slope sample.')
  return { mass, sum: [x * mass, y * mass], outer: [x * x * mass, x * y * mass, y * y * mass] }
}

export function combine(rows: readonly Moments[]): Moments {
  let mass = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    yy = 0
  for (const row of rows) {
    mass += row.mass
    x += row.sum[0]
    y += row.sum[1]
    xx += row.outer[0]
    xy += row.outer[1]
    yy += row.outer[2]
  }
  return { mass, sum: [x, y], outer: [xx, xy, yy] }
}

/** Eigenvalues of a projected ellipse. The major axis is expressed in radians in the tangent plane. */
function axes([xx, xy, yy]: Symmetric) {
  const r = Math.hypot(xx - yy, 2 * xy)
  const major = (xx + yy + r) / 2,
    minor = (xx + yy - r) / 2
  if (!Number.isFinite(major) || minor < -1e-10 * Math.max(1, major))
    fail('farCovariance', ['surface', 'covariance'], 'Slope covariance must be positive semidefinite.')
  return {
    major: Math.max(major, 0),
    minor: Math.max(minor, 0),
    angle: Math.atan2(2 * xy, xx - yy) * 0.5,
  }
}
export function statistics({ mass, sum: [x, y], outer: [xx, xy, yy] }: Moments) {
  if (!(mass > 0)) fail('farMoments', ['surface', 'mass'], 'Empty slope distribution.')
  const mean: UV = [x / mass, y / mass]
  const covariance: Symmetric = [
    xx / mass - mean[0] ** 2,
    xy / mass - mean[0] * mean[1],
    yy / mass - mean[1] ** 2,
  ]
  return { mean, covariance, normal: normalize([-mean[0], -mean[1], 1]), ...axes(covariance) }
}

/** Depth-resolved reference for a displaced height profile viewed from the left.
 * A projected point below the horizon of any previous sample is hidden. */
export function displacedMoments(height: readonly number[], step: number, elevation: number) {
  if (!(height.length >= 2 && step > 0 && elevation > 0 && elevation <= Math.PI / 2))
    fail('farProfile', ['surface', 'height'], 'Invalid displacement profile.')
  let horizon = -Infinity
  const visible: Moments[] = []
  for (let i = 0; i < height.length; i++) {
    const projected = height[i] * Math.cos(elevation) + i * step * Math.sin(elevation)
    if (projected > horizon) {
      const a = Math.max(0, i - 1),
        b = Math.min(height.length - 1, i + 1)
      visible.push(slopeMoments([(height[b] - height[a]) / ((b - a) * step), 0]))
      horizon = projected
    }
  }
  return { moments: combine(visible), masking: 1 - visible.length / height.length }
}

type Unresolved =
  { kind: 'length'; size: number; strength: number } | { kind: 'slopeMoments'; moments: Moments }
/** The length branch mirrors features/material/contract.ts surface_toksvig. Do not stack it
 * with slope filtering. Output widths are squared roughness (GGX alpha). */
export function specularAA(roughness: number, unresolved: Unresolved) {
  const base = unit(roughness, 'roughness') ** 4
  if (unresolved.kind === 'length') {
    const size = Math.min(1, Math.max(0.3, unresolved.size + 0.004))
    const alpha = Math.sqrt(clamp(base + (2 * unresolved.strength ** 2 * (1 - size)) / size))
    return { alphaX: alpha, alphaY: alpha, angle: 0 }
  }
  const { major, minor, angle } = statistics(unresolved.moments)
  return { alphaX: Math.sqrt(base + 2 * major), alphaY: Math.sqrt(base + 2 * minor), angle }
}

type Lobe = ReturnType<typeof specularAA>
function scaled(v: Vec, { alphaX, alphaY, angle }: Lobe, inverse: boolean) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const ax = Math.max(0.001, alphaX),
    ay = Math.max(0.001, alphaY)
  return (
    ((c * v[0] + s * v[1]) * (inverse ? 1 / ax : ax)) ** 2 +
    ((c * v[1] - s * v[0]) * (inverse ? 1 / ay : ay)) ** 2
  )
}
/** Anisotropic GGX density in the frame of the mean normal. */
export function ndf(h: Vec, lobe: Lobe) {
  if (h[2] <= 0) return 0
  return (
    1 /
    (Math.PI *
      Math.max(0.001, lobe.alphaX) *
      Math.max(0.001, lobe.alphaY) *
      (scaled(h, lobe, true) + h[2] * h[2]) ** 2)
  )
}
export function glint(amount: number, probability: number, u: number) {
  unit(amount, 'amount')
  unit(probability, 'probability')
  unit(u, 'sample')
  return probability === 0 ? 1 : 1 - amount + (u < probability ? amount / probability : 0)
}

/** Directional response including foreshortening. Apply the same incident light and
 * transmittance to particle and mean contributions. */
export function shade(wi: Vec, wo: Vec, lobe: Lobe, color: RGB, metalness: number, particle = 1): RGB {
  const l = normalize(wi),
    v = normalize(wo)
  if (l[2] <= 0 || v[2] <= 0) return [0, 0, 0]
  unit(metalness, 'metalness')
  const h = normalize([l[0] + v[0], l[1] + v[1], l[2] + v[2]])
  const smith = (a: Vec) => Math.sqrt(scaled(a, lobe, false) + a[2] ** 2)
  const reflection = (particle * ndf(h, lobe) * 0.5 * l[2]) / (l[2] * smith(v) + v[2] * smith(l))
  const edge = (1 - clamp(dot(h, v))) ** 5
  const component = (a: number) => {
    const f0 = 0.04 * (1 - metalness) + a * metalness
    const f = f0 + (1 - f0) * edge
    return f * reflection + ((1 - f) * (1 - metalness) * a * l[2]) / Math.PI
  }
  return [component(color[0]), component(color[1]), component(color[2])]
}

export type Layer = Readonly<{ key: string; linear: RGB; roughness: number; slope: UV; weight: number }>
/** Aggregate only compatible lobes; multiple coated interfaces cannot be averaged as a mixture. */
export function prefilter(samples: readonly Layer[]) {
  const groups = new Map<string, Layer[]>()
  for (const sample of samples) {
    if (!groups.has(sample.key)) groups.set(sample.key, [])
    groups.get(sample.key)!.push(sample)
  }
  if (groups.size > 2) return { kind: 'direct' } as const
  const lobes = [...groups.entries()].map(([key, group]) => {
    const moments = combine(group.map((s) => slopeMoments(s.slope, s.weight)))
    const channel = (i: number) => group.reduce((n, s) => n + s.linear[i] * s.weight, 0) / moments.mass
    const stats = statistics(moments)
    const roughness =
      (group.reduce((n, s) => n + unit(s.roughness, 'roughness') ** 4 * s.weight, 0) / moments.mass) **
      0.25
    return {
      key,
      mass: moments.mass,
      normal: stats.normal,
      linear: [channel(0), channel(1), channel(2)] as RGB,
      roughness,
      moments,
      lobe: specularAA(roughness, { kind: 'slopeMoments', moments }),
    }
  })
  return { kind: 'mixture', lobes } as const
}

/** Derivatives in base texels. The short axis sets mip level, the long one sets tap count. */
export function chooseAppearance([x, y]: UV, [z, w]: UV, maxMip: number) {
  const { major, minor, angle } = axes([x * x + z * z, x * y + z * w, y * y + w * w])
  const width = Math.sqrt(major),
    height = Math.max(1, Math.sqrt(minor))
  const lod = Math.min(maxMip, Math.log2(height))
  return {
    level: Math.floor(lod),
    mix: lod - Math.floor(lod),
    width,
    angle,
    taps: Math.max(1, Math.ceil(width / height)),
  }
}

/** Split an elongated footprint into groups, without silently truncating its end points. */
export function* filter(uv: UV, ellipse: ReturnType<typeof chooseAppearance>, limit = 16) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    fail('farTaps', ['surface', 'limit'], 'Invalid anisotropic tap budget.')
  const { angle, taps, width } = ellipse
  for (let start = 0; start < taps; start += limit) {
    const batch: { at: UV; weight: number }[] = []
    for (let i = start; i < Math.min(start + limit, taps); i++) {
      const d = ((i + 0.5) / taps - 0.5) * width
      batch.push({ at: [uv[0] + d * Math.cos(angle), uv[1] + d * Math.sin(angle)], weight: 1 / taps })
    }
    yield batch
  }
}
export function detailTexture(texels: readonly { srgb: RGB; weight: number }[]): RGB {
  const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const total = texels.reduce((s, t) => s + t.weight, 0)
  if (!(total > 0)) fail('farKernel', ['surface', 'texels'], 'Empty color footprint.')
  const c = (i: number) =>
    texels.reduce((s, t) => s + t.weight * linear(unit(t.srgb[i], 'srgb')), 0) / total
  return [c(0), c(1), c(2)]
}

export function microBands(
  at: UV,
  footprint: number,
  components: readonly { wave: UV; amplitude: number; phase: number }[],
) {
  let offset = 0,
    x = 0,
    y = 0,
    bound = 0
  const hidden: Moments[] = []
  for (const {
    wave: [a, b],
    amplitude,
    phase,
  } of components) {
    const resolved = clamp(2 - 4 * Math.hypot(a, b) * footprint)
    const t = 2 * Math.PI * (a * at[0] + b * at[1]) + phase
    const slope = 2 * Math.PI * amplitude
    offset += amplitude * Math.sin(t) * resolved
    x += a * slope * Math.cos(t) * resolved
    y += b * slope * Math.cos(t) * resolved
    bound += Math.abs(amplitude)
    const variance = (1 - resolved * resolved) * 0.5 * slope * slope
    hidden.push({ mass: 0, sum: [0, 0], outer: [a * a * variance, a * b * variance, b * b * variance] })
  }
  return { offset, bound, normal: normalize([-x, -y, 1]), residual: { ...combine(hidden), mass: 1 } }
}
