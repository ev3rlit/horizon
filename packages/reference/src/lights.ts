import { cosinePdf, lambert, powerWeight } from './bsdf'
import { offset, type Intersector } from './intersect'
import { add, black, dot, mul, scale, sub, type Vec } from './math'
import type { Scene } from './scene'
import { chooseLight, type LightCdf } from './spatial'

type Light = Scene['lights'][number]

export function solidAnglePdf(light: Light, count: number, distance2: number, cosLight: number) {
  // Includes the probability of choosing this emitter.
  return cosLight > 0 ? distance2 / (cosLight * light.area * count) : 0
}

// Both NEE and the next BSDF hit must evaluate the same distribution
// from the previous scattering point. The uniform path retains its PDF.
export function emitterPdf(
  scene: Scene,
  id: number,
  distance2: number,
  cosLight: number,
  cdf?: LightCdf,
) {
  const light = scene.lights[id]
  return cdf
    ? solidAnglePdf(light, 1, distance2, cosLight) * (cdf[id + 1] - cdf[id])
    : solidAnglePdf(light, scene.lights.length, distance2, cosLight)
}

export function sampleLight(
  scene: Scene,
  index: Intersector,
  p: Vec,
  n: Vec,
  albedo: Vec,
  choose: number,
  u: number,
  v: number,
  counters: { shadow: number },
  cdf?: LightCdf,
): Vec {
  const count = scene.lights.length
  if (!count) return black
  const i = cdf ? chooseLight(cdf, choose) : Math.floor(choose * count)
  const light = scene.lights[i]
  const target = add(light.corner, add(scale(light.u, u), scale(light.v, v)))
  const delta = sub(target, p)
  const distance2 = dot(delta, delta)
  if (!distance2) return black
  const wi = scale(delta, 1 / Math.sqrt(distance2))
  const cosine = dot(n, wi)
  const pdf = emitterPdf(scene, i, distance2, -dot(light.normal, wi), cdf)
  if (cosine <= 0 || pdf <= 0) return black
  // Offset both ends for visibility only. Geometry factors use the actual endpoints.
  const origin = offset(p, n)
  const direction = sub(offset(target, light.normal), origin)
  counters.shadow++
  if (index.occluded({ origin, direction }, 1)) return black
  const weight = powerWeight(pdf, cosinePdf(cosine))
  return scale(mul(lambert(albedo), light.radiance), (cosine * weight) / pdf)
}
