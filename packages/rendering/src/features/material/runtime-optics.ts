import { pass, read, write } from '../../ir/build'
import { fail } from '../../ir/fault'
import { literal, within, type Surface } from './node'
import { surface, shading } from './surface'

/** A scalar optical layer in incident-to-base order. Angles use radians, absorption
 * is in inverse metres, and an anisotropic axis lies in the local tangent plane. */
export type OpticalLayer = Readonly<
  { weight: number } & (
    | { kind: 'coat'; roughness: number }
    | { kind: 'anisotropic'; axis: readonly [number, number]; roughness: number }
    | { kind: 'thin'; thicknessM: number; absorption: number; ior: number }
    | { kind: 'subsurface'; thicknessM: number; radiusM: number }
    | { kind: 'cloth' }
    | { kind: 'film'; thicknessNm: number; ior: number; substrateIor: number }
  )
>
/** Unit illumination on a passive substrate at one wavelength. */
export type OpticalSample = Readonly<{
  cosine: number
  azimuth: number
  wavelengthNm: number
  albedo: number
}>
/** Energy fractions per unit incident light. The scattered fraction is available for spatial diffusion. */
export type OpticalResponse = Readonly<{
  reflected: number
  transmitted: number
  scattered: number
  absorbed: number
}>

function active(layers: readonly OpticalLayer[]) {
  return layers.filter((layer) => {
    within(layer.weight, 'weight', 0, 1)
    if ('roughness' in layer) within(layer.roughness, 'roughness', 0, 1)
    if ('axis' in layer) {
      const [x, y] = layer.axis
      if (!Number.isFinite(Math.hypot(x, y)) || !Math.hypot(x, y))
        fail('material.domain', ['axis'], 'A projected groove needs nonzero length', {}, 'validation')
    }
    if ('thicknessM' in layer) within(layer.thicknessM, 'thicknessM', 0, 1e4)
    if ('ior' in layer) within(layer.ior, 'ior', 1, 10)
    if (layer.kind === 'film') {
      within(layer.thicknessNm, 'thicknessNm', 0, 1e6)
      within(layer.substrateIor, 'substrateIor', 1, 10)
      if (!layer.thicknessNm) return false
    }
    if (layer.kind === 'thin') within(layer.absorption, 'absorption', 0, 1e8)
    if (layer.kind === 'subsurface') within(layer.radiusM, 'radiusM', 1e-9, 1e4)
    return layer.weight > 0
  })
}

/** Attaches the equivalent single-model shader when the existing surface has sufficient
 * parameters. Layered, spectral or thickness-dependent responses need the separate pass. */
export function opticalSurface(base: Surface, layers: readonly OpticalLayer[]): Surface {
  const enabled = active(layers)
  if (!enabled.length) return base
  if (enabled.length === 1) {
    const layer = enabled[0]
    if (layer.kind === 'coat')
      return surface.with(base, { shading: shading.clearCoat(layer.weight, layer.roughness) })
    if (layer.kind === 'anisotropic') {
      const [x, y] = layer.axis
      if (x === 0 || y === 0)
        return surface.with(base, {
          roughness: layer.roughness,
          shading: shading.anisotropic(layer.weight, x === 0 ? 'v' : 'u'),
        })
    }
    if (layer.kind === 'subsurface')
      return surface.with(base, { shading: shading.subsurface(scatter(layer)) })
    if (layer.kind === 'thin' && layer.absorption === 0 && layer.ior === 1)
      return surface.with(base, { shading: shading.thin(layer.weight) })
  }
  return fail(
    'material.unsupported',
    ['layers'],
    'Use materialOpticalPass for this optical stack',
    {},
    'validation',
  )
}

type Layer<K extends OpticalLayer['kind']> = Extract<OpticalLayer, { kind: K }>
const scatter = (layer: Layer<'subsurface'>) =>
  -layer.weight * Math.expm1(-layer.thicknessM / layer.radiusM)
const angle = (layer: Layer<'anisotropic'>) => Math.atan2(layer.axis[1], layer.axis[0])
const interfaceAmplitude = (a: number, b: number) => (a - b) / (a + b)
function film(layer: Layer<'film'>) {
  const { ior, substrateIor, thicknessNm } = layer
  const a = interfaceAmplitude(1, ior),
    b = interfaceAmplitude(ior, substrateIor)
  return {
    constant: a * a + b * b,
    cross: 2 * a * b,
    denominator: 1 + (a * b) ** 2,
    phase: 4 * Math.PI * thicknessNm * ior,
  }
}

/** Evaluates a directional, single-wavelength energy budget for a layered image pass.
 * Reflection removes its share before the next layer sees the residual incident energy. */
export function evaluateMaterialOptics(
  layers: readonly OpticalLayer[],
  sample: OpticalSample,
): OpticalResponse {
  const { cosine, azimuth, wavelengthNm, albedo } = sample
  within(cosine, 'cosine', 0, 1)
  within(albedo, 'albedo', 0, 1)
  within(wavelengthNm, 'wavelengthNm', 100, 1e5)
  within(azimuth, 'azimuth', -1e6, 1e6)
  const rim = (1 - cosine) ** 5
  let reflected = 0,
    transmitted = 0,
    scattered = 0,
    remaining = 1
  for (const layer of active(layers)) {
    let share = 0
    switch (layer.kind) {
      case 'coat':
        share = layer.weight * (0.04 + 0.96 * rim) * (1 - 0.25 * layer.roughness)
        break
      case 'cloth':
        share = layer.weight * rim
        break
      case 'anisotropic': {
        const sin = Math.sin(azimuth - angle(layer))
        share = (layer.weight * (0.04 + 0.96 * rim)) / (1 + (sin * sin) / (0.001 + layer.roughness ** 2))
        break
      }
      case 'film': {
        const f = film(layer)
        const cosFilm = Math.sqrt(1 - (1 - cosine * cosine) / layer.ior ** 2)
        const c = f.cross * Math.cos((f.phase * cosFilm) / wavelengthNm)
        share = (layer.weight * (f.constant + c)) / (f.denominator + c)
        break
      }
      case 'thin': {
        const through = remaining * layer.weight
        const f0 = interfaceAmplitude(1, layer.ior) ** 2
        const r = layer.ior === 1 ? 0 : f0 + (1 - f0) * rim
        reflected += through * r
        transmitted +=
          through * (1 - r) * Math.exp((-layer.thicknessM * layer.absorption) / Math.max(cosine, 1e-6))
        remaining -= through
        continue
      }
      case 'subsurface': {
        const removed = remaining * scatter(layer)
        scattered += removed
        remaining -= removed
        continue
      }
    }
    const bounce = remaining * Math.min(1, Math.max(0, share))
    reflected += bounce
    remaining -= bounce
  }
  reflected += remaining * albedo
  const absorbed = Math.max(0, 1 - reflected - transmitted - scattered)
  checkOpticalEnergy({ reflected, transmitted, scattered })
  return { reflected, transmitted, scattered, absorbed }
}

/** Rejects non-finite, negative or over-unity integrated output under unit white illumination. */
export function checkOpticalEnergy(response: Omit<OpticalResponse, 'absorbed'>): void {
  const { reflected, transmitted, scattered } = response
  if (
    ![reflected, transmitted, scattered].every((n) => Number.isFinite(n) && n >= 0) ||
    reflected + transmitted + scattered > 1.01
  )
    fail('material.energy', ['optics'], 'Invalid passive optical response', {}, 'validation')
}

/** Normalised radial scattering weights for physical distances and optional cell areas. */
export function scatteringWeights(
  radiusM: number,
  distancesM: readonly number[],
  areasM2?: readonly number[],
): number[] {
  within(radiusM, 'radiusM', 1e-9, 1e4)
  if (!distancesM.length || (areasM2 && areasM2.length !== distancesM.length))
    fail('material.domain', ['distancesM'], 'Expected one distance per receiving area', {}, 'validation')
  const min = distancesM.reduce((a, b) => Math.min(a, b), Infinity)
  const values = distancesM.map(
    (d, i) =>
      Math.exp(-(within(d, 'distanceM', 0, 1e8) - min) / radiusM) *
      within(areasM2?.[i] ?? 1, 'areaM2', 1e-15, 1e15),
  )
  const total = values.reduce((a, b) => a + b, 0)
  return values.map((v) => v / total)
}

function shaderLayer(layer: OpticalLayer, index: number): string {
  const w = literal(layer.weight)
  let share: string
  switch (layer.kind) {
    case 'coat':
      share = w + ' * dielectric * ' + literal(1 - 0.25 * layer.roughness)
      break
    case 'cloth':
      share = w + ' * rim'
      break
    case 'anisotropic': {
      const s = 'sin(ray.y - ' + literal(angle(layer)) + ')'
      share =
        w +
        ' * dielectric / (1.0 + ' +
        s +
        ' * ' +
        s +
        ' / ' +
        literal(0.001 + layer.roughness ** 2) +
        ')'
      break
    }
    case 'film': {
      const f = film(layer)
      const c =
        literal(f.cross) +
        ' * cos(' +
        literal(f.phase) +
        ' * sqrt(max(0.0, 1.0 - (1.0 - mu * mu) / ' +
        literal(layer.ior ** 2) +
        ')) / ray.z)'
      share =
        w + ' * (' + literal(f.constant) + ' + ' + c + ') / (' + literal(f.denominator) + ' + ' + c + ')'
      break
    }
    case 'thin': {
      const f0 = interfaceAmplitude(1, layer.ior) ** 2
      const reflection = layer.ior === 1 ? '0.0' : literal(f0) + ' + ' + literal(1 - f0) + ' * rim'
      return `let thin_${index} = ${reflection};
        reflected += pending * ${w} * thin_${index};
        transmitted += pending * ${w} * (1.0 - thin_${index}) * exp(-${literal(layer.thicknessM * layer.absorption)} / max(mu, 1e-6));
        pending *= 1.0 - ${w};`
    }
    case 'subsurface':
      return `scattered += pending * ${literal(scatter(layer))};
        pending *= 1.0 - ${literal(scatter(layer))};`
  }
  return `let bounce_${index} = pending * saturate(${share});
      reflected += bounce_${index};
      pending -= bounce_${index};`
}

/** Builds an independent image pass for optical stacks. Input RGBA carries incidence
 * cosine, tangent azimuth, wavelength (nm) and substrate reflectance. Output RGBA carries
 * reflected, transmitted, spatially scattered and absorbed fractions. Supply equal extents. */
export function materialOpticalPass(
  id: string,
  options: Readonly<{
    input: string
    output: string
    layers: readonly OpticalLayer[]
  }>,
) {
  const statements = active(options.layers).map(shaderLayer)
  return pass.image(id, {
    reads: [read(options.input, { as: 'optical_samples' })],
    writes: [write(options.output, { as: 'optical_result' })],
    program: `fn kernel(id: vec3u) -> Out {
      let ray = textureLoad(optical_samples, vec2i(id.xy), 0);
      let mu = saturate(ray.x);
      let rim = pow(1.0 - mu, 5.0);
      let dielectric = 0.04 + 0.96 * rim;
      var reflected = 0.0;
      var transmitted = 0.0;
      var scattered = 0.0;
      var pending = 1.0;
      ${statements.join('\n')}
      reflected += pending * saturate(ray.w);
      let absorbed = max(0.0, 1.0 - reflected - transmitted - scattered);
      return Out(vec4f(reflected, transmitted, scattered, absorbed));
    }`,
  })
}
