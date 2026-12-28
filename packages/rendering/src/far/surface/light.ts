import { atmosphere, skyComposite } from '../../features/atmosphere'
import { groundFog } from '../../features/fog/ground'
import { mediumMarch } from '../../features/fog/march'
import { cascadedShadows } from '../../features/shadow/cascaded'
import { fail } from '../../ir/fault'
import { unit, type RGB } from './sampling'

/** Compose with the scene's existing sun, terrain, cloud and medium slots. Only one fog density. */
export function distantLighting(
  air: Parameters<typeof atmosphere>[0],
  fog: Parameters<typeof groundFog>[0] | false,
) {
  return [
    atmosphere(air),
    ...(fog === false ? [] : [groundFog(fog), mediumMarch()]),
    cascadedShadows({ distance: 4000 }),
    skyComposite(),
  ]
}

type Point = readonly [number, number, number]
type Medium = Readonly<{ extinction: RGB; source: RGB }>
export type Transfer = Readonly<{ light: RGB; transmission: RGB }>
const channels = (fn: (i: number) => number): RGB => [fn(0), fn(1), fn(2)]

/** Single scattering reference in metres. The production atmosphere also handles planetary curvature
 * and multiple scattering. All phase functions and scale heights match features/atmosphere/air.ts. */
export function airSample(
  profile: {
    rayleigh: RGB
    rayleighHeight: number
    mie: RGB
    mieAbsorption: RGB
    mieHeight: number
    mieForward: number
  },
  height: number,
  cosine: number,
  sun: RGB,
): Medium {
  const h = Math.max(height, 0),
    g = profile.mieForward
  if (!(Math.abs(cosine) <= 1 && Math.abs(g) < 1 && profile.rayleighHeight > 0 && profile.mieHeight > 0))
    fail('farAir', ['surface', 'profile'], 'Invalid phase or scale height.')
  const molecular = Math.exp(-h / profile.rayleighHeight),
    haze = Math.exp(-h / profile.mieHeight)
  const rayleigh = (3 * (1 + cosine * cosine)) / (16 * Math.PI)
  const mie =
    (2 * rayleigh * (1 - g * g)) / (2 + g * g) / Math.max(1 + g * g - 2 * g * cosine, 1e-5) ** 1.5
  return {
    extinction: channels(
      (i) => profile.rayleigh[i] * molecular + (profile.mie[i] + profile.mieAbsorption[i]) * haze,
    ),
    source: channels(
      (i) => sun[i] * (profile.rayleigh[i] * molecular * rayleigh + profile.mie[i] * haze * mie),
    ),
  }
}

export function heightFog(
  height: number,
  layer: { extinction: number; falloff: number; depth: number },
  illumination: RGB,
): Medium {
  if (!(layer.extinction >= 0 && layer.falloff > 0))
    fail('farFog', ['surface', 'layer'], 'Invalid fog density or height.')
  const e = layer.extinction * Math.exp(-Math.max(0, height - layer.depth) / layer.falloff)
  return { extinction: [e, e, e], source: channels((i) => illumination[i] * e) }
}

/** Integrate the optical depth of each *distinct* medium once. Source includes shadowed irradiance. */
export function volume(
  distance: number,
  steps: number,
  layers: readonly { key: string; at: (distance: number) => Medium }[],
): Transfer {
  if (new Set(layers.map((l) => l.key)).size !== layers.length)
    fail('farMedium', ['surface', 'layers'], 'The same medium is counted twice.')
  if (!(distance >= 0 && Number.isFinite(distance) && Number.isSafeInteger(steps) && steps > 0))
    fail('farRay', ['surface', 'ray'], 'Invalid integration interval.')
  const d = distance / steps
  const light: [number, number, number] = [0, 0, 0],
    transmission: [number, number, number] = [1, 1, 1]
  for (let s = 0; s < steps; s++) {
    const samples = layers.map((l) => l.at((s + 0.5) * d))
    for (let i = 0; i < 3; i++) {
      let e = 0,
        j = 0
      for (const sample of samples) {
        e += sample.extinction[i]
        j += sample.source[i]
      }
      if (!(e >= 0 && Number.isFinite(e) && Number.isFinite(j)))
        fail('farMedium', ['surface', 'layers'], 'Unknown or negative extinction.')
      light[i] += transmission[i] * j * (e === 0 ? d : -Math.expm1(-e * d) / e)
      transmission[i] *= Math.exp(-e * d)
    }
  }
  return { light, transmission }
}

export function aerial(surface: RGB, air: Transfer, fog?: Transfer): RGB {
  const apply = (s: RGB, a: Transfer) => channels((i) => a.light[i] + a.transmission[i] * s[i])
  const behind = apply(surface, air)
  return fog ? apply(behind, fog) : behind
}

type Bounds = Readonly<{ min: Point; max: Point }>
export type Caster = Bounds & { id: string; children?: readonly Caster[]; error: number }
/** Intersect caster bounds with the swept receiver box toward the sun.
 * The cut is receiver-driven, independent of the camera's frustum. */
export function shadowCut(
  receiver: Bounds,
  sun: Point,
  reach: number,
  roots: readonly Caster[],
  error: number,
) {
  const l = Math.hypot(...sun)
  if (!(l > 0 && reach >= 0 && error >= 0))
    fail('farShadow', ['surface', 'sun'], 'Invalid light or extent.')
  const casters: string[] = [],
    refine: string[] = []
  function visit(node: Caster) {
    let start = 0,
      end = reach
    for (let i = 0; i < 3; i++) {
      const a = node.min[i] - receiver.max[i],
        b = node.max[i] - receiver.min[i],
        v = sun[i] / l
      if (v === 0) {
        if (a > 0 || b < 0) return
        continue
      }
      start = Math.max(start, Math.min(a / v, b / v))
      end = Math.min(end, Math.max(a / v, b / v))
      if (start > end) return
    }
    if (node.error > error) {
      if (node.children?.length) {
        node.children.forEach(visit)
        return
      }
      refine.push(node.id)
    }
    casters.push(node.id)
  }
  roots.forEach(visit)
  return { casters, refine }
}
export function shadowVisibility(distance: number, near: number, far: number) {
  const t = Math.max(0, Math.min(1, (distance - 3500) / 500))
  return (1 - t) * unit(near, 'near') + t * unit(far, 'far')
}

/** Comparison path. A tile key includes the complete light and caster revisions. */
type ShadowPage = Readonly<{
  light: string
  tile: string
  revision: number
  rendered: number
  depth: Float32Array
}>
export function shadowPage(
  key: Pick<ShadowPage, 'light' | 'tile' | 'revision'>,
  frame: number,
  previous: ShadowPage | undefined,
  draw: () => Float32Array,
) {
  if (
    previous &&
    previous.light === key.light &&
    previous.tile === key.tile &&
    previous.revision === key.revision &&
    previous.rendered <= frame
  )
    return { page: previous, age: frame - previous.rendered, redrawn: false }
  return { page: { ...key, rendered: frame, depth: draw() }, age: 0, redrawn: true }
}

/** A distance *lower* bound permits a safe step. Only confirmed interior means blocked.
 * Unknown and unresolved near-zero distances must query an exact shadow caster. */
export function traceDistance(
  origin: Point,
  sun: Point,
  reach: number,
  field: (p: Point) => number | undefined,
  scale: Point = [1, 1, 1],
  steps = 96,
) {
  const l = Math.hypot(...sun),
    min = Math.min(...scale.map(Math.abs))
  if (!(l > 0 && reach > 0 && min > 0)) return 'fallback'
  let t = 0
  for (let i = 0; i < steps; i++) {
    const d = field(channels((j) => origin[j] + (sun[j] * t) / l))
    if (d === undefined || !Number.isFinite(d)) return 'fallback'
    if (d < 0) return 'blocked'
    const advance = d * min
    if (!(advance > 1e-5)) return 'fallback'
    t += advance
    if (t >= reach) return 'clear'
  }
  return 'fallback'
}
