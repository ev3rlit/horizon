import { add, dot, normalize, scaleVector as scale } from '../engine'
import { fail } from '../ir/fault'
import type { Geometry, Integrator, Layers, Shade, TraceOptions, Vec3 } from './types'
import { makeCamera, makeSequence, scatterKey, uniform, footprint, type Ray } from './transport/camera'
import { coverage, prepareLights } from './transport/lights'
import { evaluateScatter, sampleScatter, mis, product } from './transport/scatter'

const black: Vec3 = [0, 0, 0]
const white: Vec3 = [1, 1, 1]
const maxComponent = (rgb: Vec3) => Math.max(rgb[0], rgb[1], rgb[2])
const offset = (p: Vec3) =>
  128 * Number.EPSILON * Math.max(1, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]))

/** The executable state belongs to this observation. Paths have no mutable
 * random stream or progressive accumulation; the film owns both scheduling
 * and publication. */
export function createIntegrator(geometry: Geometry, shade: Shade, options: TraceOptions): Integrator {
  const { maxBounces } = options
  if (!Number.isInteger(maxBounces) || maxBounces < 0 || maxBounces > 64)
    fail(
      'transport.bounces',
      ['output', 'transport', 'maxBounces'],
      'Expected a scattering limit from 0 to 64.',
    )
  const camera = makeCamera(options)
  const sequence = makeSequence(options)
  const lights = prepareLights(geometry, shade, options)

  function nearest(ray: Ray, path: number | undefined, depth: number, shadow = false) {
    let near = ray.min
    // Keep the original ray parameter across transparent sheets. Visibility
    // decisions never advance the scattering counter or reset the lens cone.
    for (let pass = 0; near < ray.max; pass++) {
      const hit = geometry.intersect(ray.origin, ray.direction, near, ray.max)
      if (!hit) return null
      near = hit.t + Math.max(offset(hit.position), Math.abs(hit.t) * 8 * Number.EPSILON)
      if (shadow && geometry.world.instances[hit.instance].castShadow === false) continue
      const front = dot(hit.geometric, ray.direction) < 0
      const width = footprint(ray, hit.geometric, hit.t)
      const material = shade(hit, width)
      if (!front && material.doubleSided === false) continue
      const alpha = coverage(hit, material)
      if (
        alpha === 0 ||
        (alpha < 1 &&
          (path === undefined
            ? alpha < 0.5
            : uniform(scatterKey(path, depth, pass), shadow ? 13 : 11) >= alpha))
      )
        continue
      const geometric = front ? hit.geometric : scale(hit.geometric, -1)
      let normal = normalize(material.normal, geometric)
      if (dot(normal, geometric) < 0) normal = scale(normal, -1)
      if (dot(normal, ray.direction) >= 0) normal = geometric
      return { hit, material, normal, geometric, width }
    }
    return null
  }

  function center(x: number, y: number) {
    const ray = camera(x, y)
    const panel = lights.panel(ray)
    if (panel) ray.max = panel.t
    const found = nearest(ray, undefined, 0)
    return found
      ? { instance: found.hit.instance, normal: found.normal, depth: found.hit.t }
      : { instance: -1, normal: black, depth: 0 }
  }

  function sample(x: number, y: number, index: number): Layers {
    const path = sequence(x, y, index)
    let ray = camera(x, y, scatterKey(path, 0))
    const film: Layers = { emission: black, direct: black, indirect: black }
    let throughput = white
    let previousPdf = 0
    for (let depth = 0; depth <= maxBounces; depth++) {
      const panel = lights.panel(ray)
      if (panel) ray.max = panel.t
      const found = nearest(ray, path, depth)
      const emission = found
        ? lights.fromSurface(found.hit, found.material, ray, previousPdf)
        : panel
          ? lights.fromPanel(panel.rect, panel.t, ray, previousPdf)
          : lights.environment(ray.direction, previousPdf)
      const layer = depth === 0 ? 'emission' : depth === 1 ? 'direct' : 'indirect'
      film[layer] = add(film[layer], product(throughput, emission))
      if (!found || depth === maxBounces) break

      const { hit, material, normal, geometric, width } = found
      const scatter = {
        base: material.base,
        metallic: material.metallic,
        roughness: material.roughness,
        lambert: material.diffuse === true,
      }
      if (scatter.lambert && maxComponent(scatter.base) === 0) break
      const key = scatterKey(path, depth)
      const outgoing = scale(ray.direction, -1)
      const branch = uniform(key, 8)
      const isGlossy = !scatter.lambert && branch < (1 + scatter.metallic) * 0.5
      const spread = Math.max(
        ray.spread,
        isGlossy ? 2 * Math.tan(scatter.roughness ** 2 * Math.PI * 0.25) : 2,
      )
      const eps = offset(hit.position)
      const source = lights.sample(hit.position, key, width, spread)
      if (source && dot(source.direction, geometric) > 0 && source.pdf > 0) {
        const response = evaluateScatter(scatter, normal, outgoing, source.direction)
        if (response) {
          // Both endpoints stay fixed on this segment. Exclude their
          // roundoff bounds so the sampled light cannot occlude itself.
          const limit = Number.isFinite(source.distance)
            ? source.distance - Math.max(eps, source.distance * 128 * Number.EPSILON)
            : Infinity
          const shadow = {
            origin: hit.position,
            direction: source.direction,
            min: eps,
            max: limit,
            width,
            spread,
          }
          if (limit > eps && !lights.panel(shadow) && !nearest(shadow, path, depth, true)) {
            const weight = source.delta ? 1 : mis(source.pdf, response.pdf)
            const value = scale(
              product(product(source.radiance, response.value), throughput),
              weight / source.pdf,
            )
            const target = depth === 0 ? 'direct' : 'indirect'
            film[target] = add(film[target], value)
          }
        }
      }

      const next = sampleScatter(scatter, normal, outgoing, branch, uniform(key, 9), uniform(key, 10))
      if (!next || dot(next.direction, geometric) <= 0) break
      throughput = product(throughput, next.weight)
      if (!(maxComponent(throughput) > 0)) break
      if (depth + 1 >= 4) {
        const survival = Math.min(0.95, Math.max(0.05, maxComponent(throughput)))
        if (uniform(key, 12) >= survival) break
        throughput = scale(throughput, 1 / survival)
      }
      previousPdf = next.pdf
      ray = {
        origin: add(hit.position, scale(geometric, eps)),
        direction: next.direction,
        min: eps,
        max: Infinity,
        width,
        spread,
      }
    }
    return film
  }
  return { sample, center }
}
