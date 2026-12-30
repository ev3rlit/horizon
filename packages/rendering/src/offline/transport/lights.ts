import { add, cross, dot, normalize, scaleVector as scale, subtract } from '../../engine'
import { fail } from '../../ir/fault'
import type { Light } from '../../scene/types'
import type { LightGroups, Face, Geometry, Hit, Shade, Shading, TraceOptions, Vec3 } from '../types'
import { uniform, type Ray } from './camera'
import { around, mis } from './scatter'

const black: Vec3 = [0, 0, 0]
const positive = (rgb: Vec3) => rgb[0] > 0 || rgb[1] > 0 || rgb[2] > 0
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const windowAt = (distance2: number, range: number) =>
  clamp(1 - (Math.max(distance2, 1e-4) / (range * range)) ** 2) ** 2
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const coverage = (hit: Hit, shading: Shading) =>
  hit.surface.alphaCutoff === undefined
    ? clamp(shading.alpha)
    : Number(shading.alpha >= hit.surface.alphaCutoff)

type Sample = { direction: Vec3; distance: number; radiance: Vec3; pdf: number; delta?: boolean }
type Source = (point: Vec3, key: number, width: number, spread: number) => Sample | null
type Disk = { axis: Vec3; cosine: number; pdf: number; radiance: Vec3 }
type Rect = {
  center: Vec3
  right: Vec3
  up: Vec3
  n: Vec3
  w: number
  h: number
  area: number
  range: number
  radiance: Vec3
}

export function directional(light: Extract<Light, { kind: 'directional' }>): Disk {
  const axis = scale(normalize(light.direction), -1)
  const radius = light.angularRadius ?? 0
  if (!Number.isFinite(radius) || radius < 0 || radius > Math.PI / 2)
    fail(
      'light.radius',
      ['lights', light.id, 'angularRadius'],
      'A solar disk has an angular radius from zero to pi/2.',
    )
  const cosine = Math.cos(radius)
  const pdf = cosine === 1 ? 0 : 1 / (2 * Math.PI * (1 - cosine))
  const radiance = scale(
    light.color,
    light.illuminance / (pdf === 0 ? 1 : Math.PI * Math.sin(radius) ** 2),
  )
  return { axis, cosine, pdf, radiance }
}

function rectangle(light: Extract<Light, { kind: 'rectangle' }>): Rect {
  const n = normalize(light.direction)
  const horizontal = subtract(light.right, scale(n, dot(light.right, n)))
  const area = light.width * light.height
  if (!(light.width > 0 && light.height > 0 && dot(horizontal, horizontal) > 0))
    fail(
      'light.rectangle',
      ['lights', light.id],
      'A rectangular emitter needs two independent axes and positive dimensions.',
    )
  const right = normalize(horizontal)
  return {
    center: light.position,
    right,
    up: cross(n, right),
    n,
    w: light.width,
    h: light.height,
    area,
    range: light.range,
    radiance: scale(light.color, light.candela / area),
  }
}

function rectRadiance(r: Rect, p: Vec3) {
  const d = subtract(r.center, p)
  return scale(r.radiance, windowAt(dot(d, d), r.range))
}

function pointSource(l: Extract<Light, { kind: 'spot' | 'point' }>): Source {
  if (l.radius !== undefined && l.radius !== 0)
    fail(
      'light.radius',
      ['lights', l.id, 'radius'],
      'Finite-radius point and spot lights require sphere sampling.',
      { needs: 'sphere.light' },
    )
  const axis = l.kind === 'spot' ? normalize(l.direction) : null
  return (p) => {
    const delta = subtract(l.position, p)
    const r2 = dot(delta, delta)
    if (!(r2 > 0) || r2 >= l.range * l.range) return null
    const distance = Math.sqrt(r2)
    const direction = scale(delta, 1 / distance)
    let gain = (windowAt(r2, l.range) * l.candela) / Math.max(1e-4, r2)
    if (l.kind === 'spot' && axis) {
      const outer = Math.cos(l.outer)
      gain *= clamp((-dot(direction, axis) - outer) / Math.max(1e-4, Math.cos(l.inner) - outer)) ** 2
    }
    return { direction, distance, radiance: scale(l.color, gain), pdf: 1, delta: true }
  }
}

/** The only retained geometry for a large emitter is the inverse sampling table.
 * Vertex data and the interpolant remain in the shared acceleration structure. */
class Emitter {
  area = 0
  private count = 0
  private cumulative = new Float64Array(4)
  private ids = new Uint32Array(4)
  private readonly stored: Face[] | undefined
  constructor(
    private readonly geometry: Geometry,
    private readonly index: number,
  ) {
    if (!geometry.face) this.stored = []
  }
  append(face: Face) {
    if (this.count === this.ids.length) {
      const ids = new Uint32Array(this.count * 2),
        cumulative = new Float64Array(this.count * 2)
      ids.set(this.ids)
      cumulative.set(this.cumulative)
      this.ids = ids
      this.cumulative = cumulative
    }
    this.area += face.area
    this.cumulative[this.count] = this.area
    this.ids[this.count++] = face.triangle
    this.stored?.push(face)
  }
  sample(key: number) {
    const target = uniform(key, 5) * this.area
    let i = 0,
      j = this.count - 1
    while (i < j) {
      const m = (i + j) >>> 1
      if (this.cumulative[m] <= target) i = m + 1
      else j = m
    }
    const face = this.stored ? this.stored[i] : this.geometry.face!(this.index, this.ids[i])
    const u = Math.sqrt(uniform(key, 6)),
      v = uniform(key, 7)
    return face.point(u * (1 - v), u * v)
  }
}

function toPoint(point: Vec3, position: Vec3) {
  const diff = subtract(position, point)
  const squared = dot(diff, diff)
  if (!(squared > 0)) return null
  const distance = Math.sqrt(squared)
  return { direction: scale(diff, 1 / distance), squared, distance }
}

/** The same three intervals drive both CPU backends and both sides of MIS.
 * Keep all active sources in support. With no weights the interval lengths
 * are counts, so addressing and probabilities match the uniform sampler. */
export function lightIntervals(sky: boolean, nLights: number, nEmitters: number, groups?: LightGroups) {
  if (
    groups &&
    ![groups.sky, groups.lights, groups.emitters].every((x) => Number.isInteger(x) && x > 0 && x <= 1024)
  )
    fail(
      'policy.unsupported',
      ['output', 'lightGroups'],
      'Expected positive integer weights from 1 to 1024',
    )
  const s = sky ? (groups?.sky ?? 1) : 0
  const l = nLights ? (groups?.lights ?? nLights) : 0
  const e = nEmitters ? (groups?.emitters ?? nEmitters) : 0
  const total = s + l + e
  const pmf = (span: number, count: number) => (!count ? 0 : span / count / total)
  return { s, l, e, total, skyP: pmf(s, +sky), lightP: pmf(l, nLights), emitterP: pmf(e, nEmitters) }
}

/** A source samples solid angle conditional on that source. Its selection
 * probability is applied once in the shared sampler and once on the competing
 * BSDF path. Analytic rectangles are intersected by both strategies. */
export function prepareLights(geometry: Geometry, shade: Shade, o: TraceOptions) {
  const disks: Disk[] = [],
    rects: Rect[] = [],
    sources: Source[] = []
  const skyActive = o.skyActive !== false
  if (skyActive)
    sources.push((_, key) => {
      const direction = around([0, 1, 0], 2 * uniform(key, 6) - 1, uniform(key, 7))
      return { direction, distance: Infinity, radiance: o.sky(direction), pdf: 1 / (4 * Math.PI) }
    })
  for (const light of [...geometry.world.lights].sort((a, b) => order(a.id, b.id))) {
    const intensity = light.kind === 'directional' ? light.illuminance : light.candela
    if (
      !Number.isFinite(intensity) ||
      intensity < 0 ||
      light.color.some((v) => v < 0 || !Number.isFinite(v))
    )
      fail('light.value', ['lights', light.id], 'Radiometric inputs must be finite and nonnegative.')
    if (
      ('direction' in light && !(dot(light.direction, light.direction) > 0)) ||
      ('range' in light && !(light.range > 0))
    )
      fail(
        'light.value',
        ['lights', light.id],
        'Local lights need a positive range and light axes must have nonzero length.',
      )
    if (intensity === 0 || !positive(light.color)) continue
    if (light.kind === 'directional') {
      const disk = directional(light)
      if (disk.pdf > 0) disks.push(disk)
      sources.push((_, key) => ({
        direction:
          disk.pdf === 0
            ? disk.axis
            : around(disk.axis, 1 - (1 - disk.cosine) * uniform(key, 6), uniform(key, 7)),
        distance: Infinity,
        radiance: disk.radiance,
        pdf: disk.pdf || 1,
        delta: disk.pdf === 0,
      }))
    } else if (light.kind === 'rectangle') {
      const r = rectangle(light)
      rects.push(r)
      sources.push((point, key) => {
        const position = add(
          r.center,
          add(scale(r.right, r.w * (uniform(key, 6) - 0.5)), scale(r.up, r.h * (uniform(key, 7) - 0.5))),
        )
        const path = toPoint(point, position)
        if (!path) return null
        const cos = -dot(path.direction, r.n)
        return cos > 0
          ? { ...path, radiance: rectRadiance(r, point), pdf: path.squared / (r.area * cos) }
          : null
      })
    } else sources.push(pointSource(light))
  }
  const nLights = sources.length - Number(skyActive)
  const emitters = new Map<number, Emitter>()
  for (const face of geometry.faces(o.emits)) {
    if (!(face.area > 0)) continue
    let source = emitters.get(face.instance)
    if (!source) emitters.set(face.instance, (source = new Emitter(geometry, face.instance)))
    source.append(face)
  }
  const ids = geometry.world.instances
  for (const [, emitter] of [...emitters].sort(([a], [b]) => order(ids[a].id, ids[b].id))) {
    sources.push((point, key, width, spread) => {
      const sample = emitter.sample(key)
      const path = toPoint(point, sample.position)
      if (!path) return null
      const cos = -dot(path.direction, sample.geometric)
      if (cos === 0) return null
      const surface = shade(sample, (width + path.distance * spread) / Math.max(1e-4, Math.abs(cos)))
      if ((cos < 0 && surface.doubleSided === false) || !positive(surface.emission)) return null
      const alpha = coverage(sample, surface)
      return alpha > 0
        ? {
            ...path,
            radiance: scale(surface.emission, alpha),
            pdf: path.squared / (emitter.area * Math.abs(cos)),
          }
        : null
    })
  }
  const { s, l, e, total, skyP, lightP, emitterP } = lightIntervals(
    skyActive,
    nLights,
    emitters.size,
    o.groups,
  )
  function sample(point: Vec3, key: number, width: number, spread: number) {
    if (!sources.length) return null
    const u = uniform(key, 4) * total
    const i =
      u < s
        ? 0
        : u < s + l
          ? +skyActive + Math.floor(((u - s) * nLights) / l)
          : +skyActive + nLights + Math.floor(((u - s - l) * emitters.size) / e)
    const pmf = u < s ? skyP : u < s + l ? lightP : emitterP
    const value = sources[i](point, key, width, spread)
    if (!value || !positive(value.radiance)) return null
    value.pdf *= pmf
    return value
  }
  function environment(direction: Vec3, previousPdf: number): Vec3 {
    let rgb = skyActive ? o.sky(direction) : black
    if (previousPdf > 0) rgb = scale(rgb, mis(previousPdf, skyP / (4 * Math.PI)))
    for (const disk of disks)
      if (dot(direction, disk.axis) >= disk.cosine) {
        const weight = previousPdf > 0 ? mis(previousPdf, disk.pdf * lightP) : 1
        rgb = add(rgb, scale(disk.radiance, weight))
      }
    return rgb
  }
  function panel(ray: Ray) {
    let nearest = ray.max,
      panel: Rect | undefined
    for (const r of rects) {
      const cos = -dot(ray.direction, r.n)
      if (!(cos > 0)) continue
      const t = dot(r.n, subtract(ray.origin, r.center)) / cos
      if (t < ray.min || t >= nearest) continue
      const local = subtract(add(ray.origin, scale(ray.direction, t)), r.center)
      if (Math.abs(dot(local, r.right)) > r.w * 0.5 || Math.abs(dot(local, r.up)) > r.h * 0.5) continue
      panel = r
      nearest = t
    }
    return panel ? { rect: panel, t: nearest } : null
  }
  function fromPanel(rect: Rect, t: number, ray: Ray, previousPdf: number) {
    const incident = rectRadiance(rect, ray.origin)
    const pdf = (lightP * t * t) / (rect.area * -dot(ray.direction, rect.n))
    return previousPdf > 0 ? scale(incident, mis(previousPdf, pdf)) : incident
  }
  function fromSurface(hit: Hit, shading: Shading, ray: Ray, previousPdf: number) {
    const emitter = emitters.get(hit.instance)
    if (!emitter || previousPdf === 0 || !positive(shading.emission)) return shading.emission
    const pdf = (emitterP * hit.t * hit.t) / (emitter.area * Math.abs(dot(ray.direction, hit.geometric)))
    return scale(shading.emission, mis(previousPdf, pdf))
  }
  return { sample, environment, panel, fromPanel, fromSurface }
}
