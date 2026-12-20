import { cosineHemisphere, cosinePdf, powerWeight } from './bsdf'
import type { Contributions } from './film'
import { offset, type Intersector } from './intersect'
import { emitterPdf, sampleLight } from './lights'
import { add, at, black, dot, mul, scale, sub, type Ray, type Vec } from './math'
import { uniform } from './sampler'
import type { Scene } from './scene'
import type { LightCdf, LightTable } from './spatial'

export const modes = ['direct', 'once', 'path'] as const
export type Mode = (typeof modes)[number]
export function counters() {
  return { camera: 0, shadow: 0, bounce: 0, maxScatter: 0, rouletteTerminations: 0 }
}
export type Counters = ReturnType<typeof counters>

export function trace(
  scene: Scene,
  index: Intersector,
  ray: Ray,
  key: number,
  mode: Mode,
  stats: Counters,
  table?: LightTable,
): Contributions {
  const result: Contributions = { direct: black, indirect: black, emission: black }
  let beta: Vec = [1, 1, 1]
  let cdf: LightCdf | undefined
  let previousPdf = 0,
    previousPoint = ray.origin
  const limit = mode === 'direct' ? 1 : mode === 'once' ? 2 : Infinity
  stats.camera++
  for (let depth = 0; ; depth++) {
    const hit = index.closest(ray)
    if (!hit || hit.face.light >= 0) {
      // A constant environment is sampled only by continuation rays. The camera
      // sees emitters unweighted. BSDF hits on a rectangle share weight with NEE.
      let le = scene.data.environment
      if (hit) {
        const light = scene.lights[hit.face.light]
        const cosLight = -dot(light.normal, ray.direction)
        if (cosLight <= 0) return result
        le = light.radiance
        if (depth > 0) {
          const delta = sub(at(ray, hit.t), previousPoint)
          const pdf = emitterPdf(scene, hit.face.light, dot(delta, delta), cosLight, cdf)
          le = scale(le, powerWeight(previousPdf, pdf))
        }
      }
      const pass = depth === 0 ? 'emission' : depth === 1 ? 'direct' : 'indirect'
      result[pass] = add(result[pass], mul(beta, le))
      return result
    }
    // Even the final allowed scattering event must be able to hit an emitter.
    if (depth >= limit) return result
    const albedo = hit.albedo ?? scene.data.materials[hit.face.material]
    if (albedo[0] === 0 && albedo[1] === 0 && albedo[2] === 0) return result
    const p = at(ray, hit.t)
    const normal = hit.face.normal
    const n = dot(normal, ray.direction) > 0 ? scale(normal, -1) : normal
    const dim = 2 + depth * 6
    cdf = table?.(p)
    const light = sampleLight(
      scene,
      index,
      p,
      n,
      albedo,
      uniform(key, dim),
      uniform(key, dim + 1),
      uniform(key, dim + 2),
      stats,
      cdf,
    )
    const pass = depth === 0 ? 'direct' : 'indirect'
    result[pass] = add(result[pass], mul(beta, light))

    // Lambert f * cos / pdf = albedo. Roulette changes path survival, not the
    // conditional direction PDF used for MIS at the next light hit.
    beta = mul(beta, albedo)
    if (depth + 1 >= 3) {
      const survive = Math.min(0.95, Math.max(beta[0], beta[1], beta[2]))
      if (uniform(key, dim + 5) >= survive) {
        stats.rouletteTerminations++
        return result
      }
      beta = scale(beta, 1 / survive)
    }
    const direction = cosineHemisphere(n, uniform(key, dim + 3), uniform(key, dim + 4))
    previousPdf = cosinePdf(dot(n, direction))
    previousPoint = p
    ray = { origin: offset(p, n), direction }
    stats.bounce++
    stats.maxScatter = Math.max(stats.maxScatter, depth + 1)
  }
}
