/** Compose surface morphs, bridge boundaries and apply shape corrections and affine warps. @module */
import { mapVertices } from './packed.js'
import { bindBridge } from './bridge.js'
export type { SiteMap, SiteSource, Layout } from './sites.js'
export type { EdgeSample, BridgeOptions } from './bridge.js'
import {
  add,
  applyCorrections,
  bounds,
  dot,
  mul,
  reject,
  resurface,
  sub,
  transformSurface,
  unit,
  vector,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import { transform, type Mat4, type Quat, type Vec3 } from 'everlight-engine/spatial'
import { surface } from './surface.js'
export type { Graph, Grid, Cage, SurfaceBind } from './surface.js'
import { applyMorph, predictResidual } from './morph.js'
export { morph, type Target, type Deltas, type ResidualModel, type ResidualFeatures } from './morph.js'

/** Apply a full affine transform including shear while preserving orientation. */
function affine(matrix: Mat4, geo: Geometry) {
  return transformSurface(
    geo,
    geo.pointKeys.map(() => matrix),
  )
}
/** Offset every point in the current space. */
function translate(offset: Vec3, geo: Geometry) {
  return affine(transform.translation(offset), geo)
}
function about(pivot: Vec3, m: Mat4, g: Geometry) {
  const offset = transform.translation(pivot)
  return affine(transform.compose(transform.compose(offset, m), transform.inverse(offset)), g)
}
/** Rotate around a pivot with a unit quaternion. */
function rotate(pivot: Vec3, q: Quat, g: Geometry) {
  return about(pivot, transform.rotation(q), g)
}
/** Scale around a pivot and adjust winding and tangent signs for reflections. */
function scale(pivot: Vec3, factors: Vec3, g: Geometry) {
  return about(pivot, transform.scale(factors), g)
}
export type Axis = 0 | 1 | 2
function radial(axis: Axis, g: Geometry, fn: (x: number, y: number, z: number) => Vector) {
  if (![0, 1, 2].includes(axis)) reject('deform.axis')
  const a = (axis + 1) % 3,
    b = (axis + 2) % 3
  return resurface(
    g,
    g.positions.map((p) => {
      const [x, y, z] = fn(p[a], p[b], p[axis])
      const q = [...p]
      q[a] = x
      q[b] = y
      q[axis] = z
      return q
    }),
  )
}
/** Rotate cross sections at a constant number of radians per axial unit. */
function twist(axis: Axis, radiansPerUnit: number, g: Geometry) {
  return radial(axis, g, (x, y, z) => {
    const t = z * radiansPerUnit
    return [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t), z]
  })
}
/** Bend a positive span through an angle in radians and reject local foldover. */
function bend(axis: Axis, angle: number, span: number, g: Geometry) {
  if (!(span > 0) || !Number.isFinite(span)) reject('deform.span')
  if (angle === 0) return g
  return radial(axis, g, (x, y, z) => {
    const r = span / angle,
      t = z / r
    if ((r - x) * r <= 0) reject('deform.fold')
    return [x + (r - x) * (1 - Math.cos(t)), y, (r - x) * Math.sin(t)]
  })
}
/** Vary cross-section scale linearly along an axis without crossing zero. */
function taper(axis: Axis, slope: number, g: Geometry) {
  return radial(axis, g, (x, y, z) => {
    const k = 1 + z * slope
    if (k <= 0) reject('deform.fold')
    return [x * k, y * k, z]
  })
}
/** Scale one axis with optional transverse volume compensation. */
function stretch(axis: Axis, factor: number, g: Geometry, preserveVolume = false) {
  if (factor <= 0) reject('deform.factor')
  const k = preserveVolume ? 1 / Math.sqrt(factor) : 1
  return radial(axis, g, (x, y, z) => [k * x, k * y, z * factor])
}
/** Apply point offsets within the specified space and distance bound. */
function displace(field: { space: string; offsets: Vectors; maximum: number }, g: Geometry) {
  if (
    field.space !== g.space ||
    field.offsets.length !== g.positions.length ||
    !Number.isFinite(field.maximum) ||
    field.maximum < 0
  )
    reject('deform.field')
  return resurface(
    g,
    g.positions.map((p, i) => {
      const d = vector(field.offsets[i])
      if (Math.hypot(...d) > field.maximum) reject('deform.range', i)
      return add(p, d)
    }),
  )
}
/** Move points along unit directions by a signed distance. */
function inflate(distance: number, normals: Vectors, g: Geometry) {
  if (normals.length !== g.positions.length) reject('deform.normals')
  return resurface(
    g,
    g.positions.map((p, i) => add(p, mul(unit(vector(normals[i])), distance))),
  )
}
/** Displace Y sinusoidally along X at a positive wavelength. */
function wave(phase: number, wavelength: number, g: Geometry, amplitude = 1) {
  if (!Number.isFinite(wavelength) || wavelength <= 0) reject('deform.wavelength')
  return resurface(
    g,
    g.positions.map(([x, y, z]) => [
      x,
      y + amplitude * Math.sin((2 * Math.PI * x) / wavelength + phase),
      z,
    ]),
  )
}
/** Propagate a radial wave across the XZ plane. */
function ripple(
  center: Vector,
  time: number,
  profile: { speed: number; amplitude: number; wavelength: number },
  g: Geometry,
) {
  if (!(profile.wavelength > 0)) reject('deform.wavelength')
  const c = vector(center)
  return resurface(
    g,
    g.positions.map(([x, y, z]) => [
      x,
      y +
        profile.amplitude *
          Math.sin(
            (2 * Math.PI * (Math.hypot(x - c[0], z - c[2]) - time * profile.speed)) / profile.wavelength,
          ),
      z,
    ]),
  )
}
/** Add repeatable vertical displacement keyed by point and integer seed. */
function noise(seed: number, scale: number, g: Geometry) {
  if (!Number.isSafeInteger(seed)) reject('deform.seed')
  return resurface(
    g,
    g.positions.map((p, i) => {
      let h = seed
      for (const c of g.pointKeys[i]) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
      return add(p, [0, (scale * h) / 2147483648, 0])
    }),
  )
}
/** Intersect parallel point rays with a plane and reject parallel projections. */
function project(target: { origin: Vector; normal: Vector }, direction: Vector, g: Geometry) {
  const n = unit(vector(target.normal)),
    d = unit(vector(direction)),
    denom = dot(n, d)
  if (Math.abs(denom) < 1e-12) reject('deform.parallel')
  return resurface(
    g,
    g.positions.map((p) => add(p, mul(d, dot(n, sub(vector(target.origin), p)) / denom))),
  )
}
/** Apply topology-preserving changes to source surfaces. */
export const deform = {
  mapVertices,
  bindBridge,
  /** Apply target weights to a bind-space surface before skinning. */
  morph: applyMorph,
  predictResidual,
  /** Reject repeated correction targets on the same surface sample. */
  corrective: applyCorrections,
  bounds,
  translate,
  rotate,
  scale,
  /** Transform points and directions with an invertible affine matrix. */
  shear: affine,
  bend,
  twist,
  taper,
  stretch,
  /** Compress an axis with optional volume compensation. */
  squash: stretch,
  displace,
  inflate,
  wave,
  ripple,
  noise,
  ...surface,
  project,
}

export type { Field, Directions, OffsetOptions, SurfaceRef, Fragment, Row } from './field.js'
export type { MorphProvider, MorphPlan, MorphSession } from './program.js'
