/** Single-band transport over an immutable observation of the same scene. @module */
import { z } from 'zod'
import { add, cross, dot, normalize, observation, scaleVector, type Vec3 } from '../engine'
import { freeze } from '../ir/data'
import { version } from '../representation'
import { compileBand, type BandEmission, type BandLayout, type BandObservation } from './band'
import { firstSurface } from './field'
import { mirrorDirection } from './optics'
import { checkIndirect, type IndirectEstimate } from './transport-gi'
import { fieldTransmission, opticalMedium, opticalPath } from './transport-medium'
export { indirectReceiver, type IndirectInput, type IndirectEstimate } from './transport-gi'
export { fieldTransmission, opticalPath, type OpticalMedium } from './transport-medium'

const ratio = z.number().min(0).max(1)
const settings = z.strictObject({
  medium: opticalMedium.optional(),
  roughness: ratio.default(0),
  samples: z.int().min(1).max(4096).optional(),
  transmission: z.record(z.string(), ratio).optional(),
  bounce: z.record(z.string(), ratio).optional(),
})
export type TransportOptions = z.input<typeof settings> & { gi?: IndirectEstimate }
type Wall = Extract<BandObservation, { kind: 'wall' }>
function check(read: observation.Observation) {
  if (!observation.valid(read) || read.quality !== 'exact')
    throw RangeError('Exact transport observation required')
}

/** Unit-disk quadrature. The hemisphere mapping already includes the cosine
 * measure. The reflection mapping is a normalised angular filter, not a BRDF. */
function direction(axis: Vec3, i: number, count: number, roughness?: number) {
  const u = normalize(cross(axis, Math.abs(axis[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0])),
    v = cross(axis, u)
  const radius = Math.sqrt((i + 0.5) / count),
    a = i * 2.399963229728653
  const disk = add(scaleVector(u, radius * Math.cos(a)), scaleVector(v, radius * Math.sin(a)))
  return roughness === undefined
    ? add(scaleVector(axis, Math.sqrt(1 - radius * radius)), disk)
    : normalize(add(axis, scaleVector(disk, roughness ** 2)))
}

export function compileTransport(input: BandLayout) {
  const layout = structuredClone(input)
  const band = layout.band.trim(),
    panels = layout.panels
  const scene = compileBand(layout)
  const ids = new Set(panels.map((p) => p.id))
  function emit(emission: BandEmission, read: observation.Observation) {
    check(read)
    const snapshot = scene.emit(emission)
    const values = { ...emission.values }
    const stamp = freeze(version(read))
    function evaluate(query: BandObservation, { gi, ...input }: TransportOptions = {}) {
      check(read)
      const { medium, roughness, samples, transmission, bounce } = settings.parse(input)
      if (gi) {
        if (query.kind !== 'wall' || bounce)
          throw RangeError('Diffuse GI requires exclusive indirect ownership')
        checkIndirect(read, band, query.position, query.normal, gi)
      }
      if (roughness && query.kind !== 'mirror') throw RangeError('Roughness requires a mirror')
      for (const key of [...Object.keys(transmission ?? {}), ...Object.keys(bounce ?? {})])
        if (!ids.has(key)) throw RangeError('Unknown optical panel')
      if (bounce && (medium || transmission))
        throw RangeError('First-bounce capture requires opaque clear-space geometry')
      const response = scene.observe(query)
      const bounced: Record<string, number> = Object.create(null)
      if (bounce) {
        // One outgoing Lambertian estimate per patch, sampled at its centre.
        // Every source contributes to the incoming hemisphere except the patch itself.
        for (const panel of panels) {
          const reflectance = bounce[panel.id] ?? 0
          const value =
            reflectance === 0
              ? 0
              : (snapshot.evaluate(
                  scene.observe({ kind: 'wall', position: panel.position, normal: panel.direction }),
                ).value *
                  reflectance) /
                Math.PI
          bounced[panel.id] = value
        }
      }
      let direct = 0,
        scattered = 0,
        indirect = gi?.value ?? 0,
        rayCount = 0
      function trace(d: Vec3, weight: number) {
        rayCount++
        const ray = normalize(d)
        let remaining = panels,
          through = 1,
          previous = 0
        while (through > 0) {
          const { hit, dist, front } = firstSurface(query.position, ray, remaining, layout.blockers)
          if (medium) {
            const end = Math.min(dist, medium.distance)
            if (end > previous) {
              const start = add(query.position, scaleVector(ray, previous))
              const T = fieldTransmission(read, band, medium, start, scaleVector(ray, end - previous))
              const segment = opticalPath([
                {
                  from: previous,
                  to: end,
                  transmission: T,
                  albedo: medium.albedo,
                  incident: medium.incident,
                },
              ])
              scattered += weight * through * segment.light
              through *= segment.transmission
            }
          }
          if (!hit) break
          if (front) {
            direct += weight * through * values[hit.id]
            indirect += weight * through * (bounced[hit.id] ?? 0)
          }
          const pass = transmission?.[hit.id] ?? 0
          if (!pass) break
          through *= pass
          previous = dist
          remaining = remaining.filter((p) => p !== hit)
        }
      }
      if (!medium && !roughness && !transmission) {
        direct = snapshot.evaluate(response).value
        if (bounce)
          indirect = scene.emit({ band, unit: 'W/(m^2*sr)', values: bounced }).evaluate(response).value
      } else if (query.kind === 'pixel') {
        const total = query.samples.reduce((s, x) => s + x.weight, 0)
        for (const sample of query.samples) trace(sample.direction, sample.weight / total)
      } else if (query.kind === 'mirror') {
        const axis = mirrorDirection(query.eye, query.position, query.normal)
        const count = roughness ? (samples ?? 32) : 1
        for (let i = 0; i < count; i++) {
          const d = roughness ? direction(axis, i, count, roughness) : axis
          if (dot(query.normal, d) > 0) trace(d, 1 / count)
        }
      } else {
        const axis = normalize(query.normal),
          count = samples ?? 256
        for (let i = 0; i < count; i++) trace(direction(axis, i, count), Math.PI / count)
      }
      const value = direct + scattered + indirect
      if (!Number.isFinite(value)) throw RangeError('Non-finite light')
      check(read)
      return freeze({
        unit: response.unit,
        band,
        value,
        direct,
        scattered,
        indirect,
        support: gi?.support ?? null,
        missing: gi?.missing ?? null,
        version: stamp,
        rayCount,
        method:
          medium || roughness || transmission || bounce || gi
            ? ('estimate' as const)
            : ('full' as const),
      })
    }
    function outgoing(query: Wall, reflectance: number, options?: TransportOptions) {
      const scale = ratio.parse(reflectance) / Math.PI
      const incoming = evaluate(query, options)
      if (incoming.unit !== 'W/m^2') throw RangeError('Diffuse return requires irradiance')
      return freeze({
        ...incoming,
        unit: 'W/(m^2*sr)' as const,
        value: incoming.value * scale,
        direct: incoming.direct * scale,
        indirect: incoming.indirect * scale,
        scattered: incoming.scattered * scale,
      })
    }
    return { evaluate, outgoing }
  }
  return { emit }
}
