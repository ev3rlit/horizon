import { z } from 'zod'
import { scatteringWeights, evaluateMaterialOptics } from './runtime-optics'
import { within } from './node'
import { fail } from '../../ir/fault'
import {
  opticalMeshSchema,
  occluderSchema,
  compileOpticalMesh,
  compileMaterialVisibility,
  rayEpsilon as eps,
  type MaterialCoverageInputs,
} from './optical-mesh'
import { bands, indexAt, bandValue, spectrumSchema, materialOpticalMedium } from './optical-spectrum'
import { boundaryReflectance } from './optical-fresnel'

const n = z.number()
const ratio = n.min(0).max(1)
const xyz = z.tuple([n, n, n]).readonly()
const axis = z
  .tuple([n, n])
  .readonly()
  .refine((v) => Math.hypot(...v) > 0)
const normal = xyz.refine((v) => Math.hypot(...v) > 0)
const tri = (v: z.ZodNumber) => z.tuple([v, v, v]).readonly()
const positive = n.min(1e-7).max(1e5)
const index = tri(n.min(1e-4).max(100))
const material = z
  .strictObject({
    ior: index,
    spectrum: spectrumSchema.optional(),
    extinction: tri(n.min(0).max(100)).optional(),
    absorptionPerM: tri(n.min(0).max(1e8)).optional(),
    scatteringPerM: tri(n.min(0).max(1e8)).optional(),
    asymmetry: n.min(-0.999).max(0.999).optional(),
    film: z.strictObject({ ior: n.min(1).max(10), thicknessNm: n.min(0).max(1e6) }).optional(),
  })
  .refine((m) => {
    if (!m.spectrum) return true
    const projection = materialOpticalMedium(m.spectrum)
    if ((m.spectrum.kind === 'conductor') !== !!m.extinction) return false
    const k = m.spectrum.kind === 'conductor' ? m.extinction : m.absorptionPerM
    const projected = 'extinction' in projection ? projection.extinction : projection.absorptionPerM
    return (
      !!k &&
      bands.every(
        (_, i) => Math.abs(m.ior[i] - projection.ior[i]) < 1e-8 && Math.abs(k[i] - projected[i]) < 1e-8,
      )
    )
  }, 'The three-band coefficients must be the projection of the declared spectrum.')
const shape = z.discriminatedUnion('kind', [
  opticalMeshSchema,
  z.strictObject({ kind: z.literal('slab'), normal, thicknessM: positive }),
  z.strictObject({ kind: z.literal('sphere'), radiusM: positive, levelM: n.optional() }),
  z.strictObject({
    kind: z.literal('facets'),
    radiusM: positive,
    table: ratio,
    crownM: positive,
    pavilionM: positive,
    sides: z.int().min(3).max(64),
  }),
])
const region = z.strictObject({ id: z.string().min(1), centerM: xyz, shape, material })
const layer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('anisotropic'), weight: ratio, roughness: ratio, axis }),
  z.strictObject({ kind: z.literal('coat'), weight: ratio, roughness: ratio }),
  z.strictObject({
    kind: z.literal('subsurface'),
    weight: ratio,
    radiusM: positive,
    thicknessM: n.nonnegative(),
  }),
])

/** Linear RGB samples at 650, 550 and 430 nm, in that order. A later region displaces
 * an earlier one. Rigid shapes are in a shared metre frame. Outer layers run once. */
export const materialTransferSchema = z
  .strictObject({
    version: z.literal(1),
    albedo: tri(ratio),
    layers: z.array(layer).max(16).readonly(),
    occluders: z.array(occluderSchema).max(32).readonly().optional(),
    regions: z
      .array(region)
      .max(32)
      .readonly()
      .refine(
        (v) => new Set(v.map((r) => r.id)).size === v.length && !v.some((r) => r.id === 'outside'),
      ),
    roughness: ratio.optional(),
    motion: z.enum(['density', 'wave', 'level']).optional(),
  })
  .readonly()

export type MaterialTransfer = z.output<typeof materialTransferSchema>
type V = readonly [number, number, number]
type Region = MaterialTransfer['regions'][number]
type Medium = Region['material']
const air: Medium = { ior: [1, 1, 1] }
const queryBands = z.array(z.number().min(430).max(650)).min(1).max(256)
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const along = (a: V, b: V, t: number): V => [a[0] + t * b[0], a[1] + t * b[1], a[2] + t * b[2]]
const scale = (v: V, t: number): V => [v[0] * t, v[1] * t, v[2] * t]
function unit(v: V): V {
  const size = Math.hypot(...v)
  if (!size || !Number.isFinite(size))
    fail('material.domain', ['direction'], 'A finite nonzero direction is required', {}, 'validation')
  return scale(v, 1 / size)
}
type Ray = { origin: V; direction: V }
type Event = { atM: V; normal: V; t: number; id: string }

// The intersection of closed half spaces gives a bounded cut, including table and pavilion.
function faces(s: Exclude<Region['shape'], { kind: 'sphere' | 'mesh' }>): [V, number][] {
  if (s.kind === 'slab') {
    const a = unit(s.normal)
    return [
      [a, s.thicknessM / 2],
      [scale(a, -1), s.thicknessM / 2],
    ]
  }
  // A small planar culet avoids a normal ambiguity at the exact pavilion tip.
  const list: [V, number][] = [
    [[0, 0, 1], s.crownM],
    [[0, 0, -1], s.pavilionM * 0.98],
  ]
  for (let i = 0; i < s.sides; i++) {
    const a = (2 * Math.PI * i) / s.sides
    for (const slope of [((1 - s.table) * s.radiusM) / s.crownM, -s.radiusM / s.pavilionM])
      list.push([[Math.cos(a), Math.sin(a), slope], s.radiusM])
  }
  return list
}

function compileRegion(r: Region) {
  const s = r.shape
  if (s.kind === 'mesh') {
    const mesh = compileOpticalMesh(s, true)
    return {
      ...r,
      inside: (p: V) => mesh.inside(along(p, r.centerM, -1)),
      hits(ray: Ray, out: Event[]) {
        let last = -Infinity
        for (const h of mesh.contacts(along(ray.origin, r.centerM, -1), ray.direction)) {
          if (h.distanceM - last <= eps) continue
          last = h.distanceM
          out.push({ id: r.id, t: last, atM: along(ray.origin, ray.direction, last), normal: h.normal })
        }
      },
    }
  }
  const planes = s.kind === 'sphere' ? [] : faces(s)
  const inside = (p: V) => {
    const u = along(p, r.centerM, -1)
    return s.kind === 'sphere'
      ? dot(u, u) <= s.radiusM ** 2 && (s.levelM === undefined || u[1] <= s.levelM)
      : planes.every(([a, b]) => dot(a, u) <= b)
  }
  function hits(ray: Ray, out: Event[]) {
    const p = along(ray.origin, r.centerM, -1),
      d = ray.direction
    function hit(t: number, n: V) {
      if (t > eps && Number.isFinite(t))
        out.push({ t, atM: along(ray.origin, d, t), normal: unit(n), id: r.id })
    }
    if (s.kind === 'sphere') {
      const h = dot(p, d),
        det = h * h - dot(p, p) + s.radiusM ** 2
      if (det <= 0) return
      for (const t of [-h - Math.sqrt(det), -h + Math.sqrt(det)]) {
        const q = along(p, d, t)
        if (s.levelM === undefined || q[1] <= s.levelM) hit(t, q)
      }
      if (s.levelM !== undefined && d[1] !== 0) {
        const t = (s.levelM - p[1]) / d[1],
          q = along(p, d, t)
        if (dot(q, q) < s.radiusM ** 2) hit(t, [0, 1, 0])
      }
      return
    }
    let enter = -Infinity,
      exit = Infinity,
      front: V = [0, 0, 1],
      back: V = front
    for (const [a, b] of planes) {
      const t = b - dot(a, p),
        k = dot(a, d)
      if (Math.abs(k) < 1e-14) {
        if (t < 0) return
      } else if (k > 0 && t / k < exit) {
        exit = t / k
        back = a
      } else if (k < 0 && t / k > enter) {
        enter = t / k
        front = a
      }
      if (exit <= enter) return
    }
    hit(enter, front)
    hit(exit, back)
  }
  return { ...r, inside, hits }
}

export type MaterialTransferInput = Readonly<{
  /** Optional diagnostic wavelengths in the common support of linear RGB inputs. */
  wavelengthsNm?: readonly number[]
  originM?: V
  direction?: V
  /** The surface sample at this pixel, before optical layers. */
  albedo?: V
  /** The exposed fraction of a conductor after applying the surface graph. */
  metallic?: number
  azimuth?: number
  maxDepth?: number
  maxPaths?: number
  /** Directional source radiance and the cosine of the scattering angle. */
  incident?: V
  scatterCosine?: number
}>

export type MaterialLightExit = Readonly<{ atM: V; direction: V; weight: number }>
export type MaterialLightEvent = Readonly<{
  from: string
  to: string
  atM: V
  distanceM: number
  reflection: number
  totalInternal: boolean
  transmitted: V | null
}>
export type MaterialLightPath = Readonly<{
  wavelengthNm: number
  reflected: number
  transmitted: number
  scattered: number
  absorbed: number
  remaining: number
  /** Portion of absorbed energy intercepted by external triangles. Never added a second time. */
  occluded?: number
  inScattered: number
  paths: number
  events: readonly MaterialLightEvent[]
  exits: readonly MaterialLightExit[]
}>
type Branch = Ray & { weight: number; depth: number }
const name = (r?: Region) => r?.id ?? 'outside'
const optical = (r?: Region) => r?.material ?? air

/** Prepares one immutable set of ordered boundaries for many incident rays. Each channel
 * follows its own reflected and refracted branches. Cut branches contribute to remaining. */
export function compileMaterialTransfer(spec: MaterialTransfer, inputs: MaterialCoverageInputs = {}) {
  const { regions, layers, albedo, occluders } = materialTransferSchema.parse(spec)
  const block = occluders?.length ? compileMaterialVisibility(occluders, inputs) : undefined
  if (block && !regions.length)
    fail(
      'material.domain',
      ['occluders'],
      'A path with scene blockers needs at least one explicit optical boundary.',
      {},
      'validation',
    )
  const shapes = regions.map(compileRegion).reverse()
  const mediumAt = (p: V) => shapes.find((shape) => shape.inside(p))
  return (input: MaterialTransferInput = {}): readonly MaterialLightPath[] => {
    const initial: Ray = {
      origin: xyz.parse(input.originM ?? [0, 0, 1]),
      direction: unit(input.direction ?? [0, 0, -1]),
    }
    const channels = input.albedo ?? albedo
    const maxPaths = z
      .int()
      .min(1)
      .max(100000)
      .parse(input.maxPaths ?? 512)
    const maxDepth = z
      .int()
      .min(1)
      .max(256)
      .parse(input.maxDepth ?? 24)
    const scatterCosine = within(input.scatterCosine ?? 0, 'scatterCosine', -1, 1)
    const eye = mediumAt(initial.origin)
    if (eye?.material.extinction)
      fail('material.domain', ['originM'], 'A ray cannot start in a conductor', {}, 'validation')
    const wavelengths = input.wavelengthsNm ? queryBands.parse(input.wavelengthsNm) : bands
    const powers = input.incident
    for (const x of channels) within(x, 'albedo', 0, 1)
    for (const x of powers ?? []) within(x, 'incident', 0, 1e12)
    return wavelengths.map((wavelengthNm) => {
      const base = bandValue(channels, wavelengthNm)
      const incident = bandValue(powers, wavelengthNm)
      const media = new Map<Medium, { ior: number; extinction: number; absorptionPerM: number }>()
      function at(m: Medium) {
        const cached = media.get(m)
        if (cached) return cached
        const response = m.spectrum
          ? indexAt(m.spectrum, wavelengthNm)
          : {
              ior: bandValue(m.ior, wavelengthNm),
              extinction: bandValue(m.extinction, wavelengthNm),
              absorptionPerM: bandValue(m.absorptionPerM, wavelengthNm),
            }
        media.set(m, response)
        return response
      }
      const top = evaluateMaterialOptics(layers, {
        cosine: Math.abs(initial.direction[2]),
        azimuth: input.azimuth ?? Math.atan2(initial.direction[1], initial.direction[0]),
        wavelengthNm,
        albedo: regions.length ? 0 : base,
      })
      let reflected = regions.length ? 0 : top.reflected,
        scattered = regions.length ? 0 : top.scattered,
        occluded = 0,
        absorbed = regions.length ? 0 : top.absorbed,
        transmitted = 0,
        remaining = 0,
        inScattered = 0,
        paths = 0
      const events: MaterialLightEvent[] = [],
        exits: MaterialLightExit[] = []
      let incidentSide = scale(initial.direction, -1)
      const queue: Branch[] = regions.length ? [{ ...initial, weight: 1, depth: 0 }] : []
      function push(at: V, d: V, weight: number, depth: number) {
        if (!weight) return
        if (depth >= maxDepth || weight < 1e-8) {
          remaining += weight
          return
        }
        // Keep a max heap so even a short path budget resolves the brightest exits first.
        let i = queue.length
        while (i > 0) {
          const parent = (i - 1) >> 1
          if (queue[parent].weight >= weight) break
          queue[i] = queue[parent]
          i = parent
        }
        queue[i] = { origin: at, direction: unit(d), weight, depth }
      }
      while (queue.length && paths < maxPaths) {
        const ray = queue[0]
        const last = queue.pop()!
        if (queue.length) {
          let i = 0
          while (2 * i + 1 < queue.length) {
            let child = 2 * i + 1
            if (child + 1 < queue.length && queue[child + 1].weight > queue[child].weight) child++
            if (queue[child].weight <= last.weight) break
            queue[i] = queue[child]
            i = child
          }
          queue[i] = last
        }
        const d = ray.direction
        paths++
        const from = mediumAt(along(ray.origin, d, eps))
        const hits: Event[] = []
        for (const s of shapes) s.hits(ray, hits)
        hits.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        // Sharing a face does not create an air gap. Query both actual media after sorting.
        const hit = hits.find((e) => mediumAt(along(e.atM, d, eps)) !== from)
        const stop = block?.(ray.origin, d, hit?.t)
        if (!hit && !stop) {
          if (from) {
            remaining += ray.weight
            continue
          }
          exits.push({ atM: ray.origin, direction: d, weight: ray.weight })
          if (dot(d, incidentSide) < 0) transmitted += ray.weight
          else reflected += ray.weight
          continue
        }
        const a = optical(from)
        const absorb = at(a).absorptionPerM,
          scatter = bandValue(a.scatteringPerM, wavelengthNm)
        const extinction = absorb + scatter
        const loss = ray.weight * -Math.expm1(-extinction * (stop?.distanceM ?? hit!.t))
        const removed = extinction ? (loss * scatter) / extinction : 0
        absorbed += loss - removed
        scattered += removed
        const g = a.asymmetry ?? 0
        // Normalized Henyey-Greenstein phase per steradian. Incoming illumination
        // is separate from the passive ray budget, and never added to transmission.
        inScattered +=
          (incident * removed * (1 - g * g)) / (4 * Math.PI * (1 + g * g - 2 * g * scatterCosine) ** 1.5)
        let weight = ray.weight - loss
        if (stop || !hit) {
          occluded += weight
          absorbed += weight
          continue
        }
        const target = mediumAt(along(hit.atM, d, eps)),
          b = optical(target)
        const normal = dot(d, hit.normal) > 0 ? scale(hit.normal, -1) : hit.normal
        if (ray.depth === 0) incidentSide = normal
        const mu = Math.min(1, -dot(normal, d))
        if (ray.depth === 0 && layers.length) {
          // A missed or blocked boundary cannot produce highlights from an outer layer.
          const response = evaluateMaterialOptics(layers, {
            cosine: mu,
            azimuth: input.azimuth ?? Math.atan2(d[1], d[0]),
            wavelengthNm,
            albedo: 0,
          })
          reflected += weight * response.reflected
          scattered += weight * response.scattered
          weight *= response.absorbed
        }
        const eta = at(a).ior / at(b).ior
        const sin2 = eta * eta * (1 - mu * mu)
        const k = at(b).extinction
        if (k && input.metallic !== undefined) {
          const exposed = within(input.metallic, 'metallic', 0, 1)
          const oxide = weight * (1 - exposed)
          reflected += oxide * base
          absorbed += oxide * (1 - base)
          weight *= exposed
        }
        const totalInternal = !k && sin2 >= 1
        const reflection = boundaryReflectance(at(a).ior, at(b).ior, k, mu, wavelengthNm, b.film)
        const out =
          totalInternal || k ? null : unit(along(scale(d, eta), normal, eta * mu - Math.sqrt(1 - sin2)))
        const bounced = along(d, normal, 2 * mu)
        events.push({
          from: name(from),
          to: name(target),
          atM: hit.atM,
          distanceM: hit.t,
          reflection,
          totalInternal,
          transmitted: out,
        })
        push(hit.atM, bounced, weight * reflection, ray.depth + 1)
        if (k) absorbed += weight * (1 - reflection)
        else if (out) push(hit.atM, out, weight * (1 - reflection), ray.depth + 1)
      }
      for (const pending of queue) remaining += pending.weight
      const energy = reflected + transmitted + scattered + absorbed + remaining
      if (!Number.isFinite(energy) || Math.abs(energy - 1) > 1e-6)
        fail(
          'material.energy',
          ['transfer'],
          'Transfer did not conserve energy',
          { energy },
          'validation',
        )
      return {
        wavelengthNm,
        reflected,
        transmitted,
        scattered,
        absorbed,
        remaining,
        inScattered,
        ...(block && { occluded }),
        paths,
        events,
        exits,
      }
    })
  }
}

/** Traces three spectral samples of a single incident ray in a serializable material. */
export function evaluateMaterialTransfer(
  spec: MaterialTransfer,
  input?: MaterialTransferInput,
  inputs?: MaterialCoverageInputs,
): readonly MaterialLightPath[] {
  return compileMaterialTransfer(spec, inputs)(input)
}

export type MaterialScatterSite = Readonly<{
  island: string
  positionM: V
  normal: V
  areaM2: number
  incoming: number
  visible?: boolean
}>

/** Redistributes reserved flux from each source to connected, visible, front-facing receivers.
 * A truncated neighbourhood is renormalized on that source's island. A nonzero
 * through weight includes a second face of the same thin, connected volume. */
export function diffuseMaterialLight(
  sites: readonly MaterialScatterSite[],
  radiusM: number,
  cutoffM = radiusM * 8,
  through = 0,
) {
  within(radiusM, 'radiusM', 1e-9, 1e4)
  within(cutoffM, 'cutoffM', 0, 1e8)
  within(through, 'through', 0, 1)
  const result = new Float64Array(sites.length)
  const normals = sites.map((s) => {
    within(s.areaM2, 'areaM2', 1e-15, 1e15)
    within(s.incoming, 'incoming', 0, 1e12)
    xyz.parse(s.positionM)
    if (!s.island || (s.visible === false && s.incoming))
      fail('material.domain', ['sites'], 'Source needs a visible connected surface', {}, 'validation')
    return unit(s.normal)
  })
  sites.forEach((s, i) => {
    if (!s.incoming) return
    const indices: number[] = [],
      distances: number[] = [],
      areas: number[] = []
    sites.forEach((other, j) => {
      if (other.island !== s.island || other.visible === false) return
      const cos = dot(normals[i], normals[j])
      const span = along(other.positionM, s.positionM, -1)
      const d = Math.hypot(...span)
      if (d > cutoffM) return
      let weight = cos
      if (cos <= 0) {
        if (!through || d <= eps) return
        // The connecting segment must enter the object here and leave it at
        // the receiver. Distance includes the actual local thickness.
        const enter = -dot(normals[i], span) / d,
          leave = dot(normals[j], span) / d
        if (enter <= 0 || leave <= 0) return
        weight = through * Math.min(1, enter * leave)
      }
      const area = other.areaM2 * weight
      if (area < 1e-15) return
      indices.push(j)
      distances.push(d)
      areas.push(area)
    })
    if (!indices.length) {
      result[i] += s.incoming
      return
    }
    const shares = scatteringWeights(radiusM, distances, areas)
    indices.forEach((j, k) => {
      result[j] += shares[k] * s.incoming
    })
  })
  return result
}
