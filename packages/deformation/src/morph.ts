import { compile } from './program.js'
import { sites } from './sites.js'
import { bridge } from './bridge.js'
import { offset, fail } from './field.js'
import { attempt } from 'everlight-engine/result'
import {
  add,
  domain,
  cross,
  dot,
  geometry,
  mul,
  reject,
  sameSource,
  applyDelta,
  sub,
  unit,
  vector,
  type Correspondence,
  type Geometry,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import { weight, type Weights } from 'everlight-engine/weights'

export type Deltas = Readonly<{ positions?: Vectors; normals?: Vectors; tangents?: Vectors }>
export type Target = Readonly<{ key: string; geometry: Geometry; deltas: Deltas }>
const channels = ['positions', 'normals', 'tangents'] as const
/** Store a shape with point deltas and optional per-corner direction deltas. */
function target(key: string, geo: Geometry, deltas: Deltas): Target {
  if (!key || !channels.some((k) => deltas[k])) reject('morph.target')
  const copy: Deltas = Object.fromEntries(
    channels.flatMap((k) => {
      const input = deltas[k]
      if (!input) return []
      if (input.length !== geo[k]?.length) reject('morph.count', k)
      return [[k, Object.freeze(input.map((p) => Object.freeze(vector(p))))]]
    }),
  )
  return Object.freeze({ key, geometry: geo, deltas: Object.freeze(copy) })
}
/** Check target uniqueness and source, space and stage compatibility. */
function validate(geo: Geometry, targets: readonly Target[]) {
  const keys = new Set<string>()
  for (const t of targets) {
    if (keys.has(t.key)) reject('morph.duplicate', t.key)
    keys.add(t.key)
    sameSource(t.geometry, geo)
    if (t.geometry.space !== geo.space || t.geometry.stage !== geo.stage) reject('animation.stage')
  }
  return { ok: true as const, keys: [...keys] }
}
/** Compute target minus base for corresponding points and direction components. */
function delta(base: Geometry, other: Geometry) {
  sameSource(base, other)
  if (other.space !== base.space || other.stage !== base.stage) reject('animation.stage')
  return Object.fromEntries(
    channels.flatMap((k) => {
      const x = base[k],
        y = other[k]
      if (!!x !== !!y) reject('morph.attribute', k)
      return x && y ? [[k, y.map((p, i) => sub(p.slice(0, 3), x[i]))]] : []
    }),
  ) as Deltas
}
function mapDeltas(t: Target, fn: (v: Vector, i: number, k: (typeof channels)[number]) => Vector) {
  return Object.fromEntries(
    channels.filter((k) => t.deltas[k]).map((k) => [k, t.deltas[k]!.map((v, i) => fn(v, i, k))]),
  ) as Deltas
}
/** Combine compatible deltas with finite coefficients that need not sum to one. */
function blend(coefficients: readonly number[], targets: readonly Target[]): Deltas {
  if (!targets.length || coefficients.length !== targets.length || !coefficients.every(Number.isFinite))
    reject('morph.coefficients')
  const geo = targets[0].geometry
  validate(geo, targets)
  return Object.fromEntries(
    channels.flatMap((k) => {
      const attr = geo[k]
      if (!attr || !targets.some((t) => !!t.deltas[k])) return []
      return [
        [
          k,
          attr.map((_, i) =>
            targets.reduce(
              (sum, t, j) => {
                const row = t.deltas[k]?.[i]
                return row ? add(sum, mul(row, coefficients[j])) : sum
              },
              [0, 0, 0],
            ),
          ),
        ],
      ]
    }),
  ) as Deltas
}
/** Add weighted deltas before skinning and restore tangent frames. */
export function applyMorph(targets: readonly Target[], coefficients: readonly number[], g: Geometry) {
  if (g.stage !== 'bind') reject('animation.stage')
  if (!targets.length && !coefficients.length) return g
  validate(g, targets)
  return applyDelta(blend(coefficients, targets), g)
}
/** Mix two shapes using complementary coefficients. */
function interpolate(w: number, a: Target, b: Target) {
  return blend([1 - w, w], [a, b])
}
/** Interpolate adjacent shapes within strictly increasing knots. */
function inBetween(knots: readonly number[], targets: readonly Target[], w: number) {
  if (
    knots.length < 2 ||
    knots.length !== targets.length ||
    knots.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= knots[i - 1])) ||
    w < knots[0] ||
    w > knots.at(-1)! ||
    !Number.isFinite(w)
  )
    reject('morph.knots')
  validate(targets[0].geometry, targets)
  const j = knots.findIndex((k, i) => i > 0 && k >= w)
  return interpolate((w - knots[j - 1]) / (knots[j] - knots[j - 1]), targets[j - 1], targets[j])
}
/** Attenuate deltas by point, sharing the mask across UV seams. */
function mask(weights: Weights, t: Target) {
  const geo = t.geometry,
    w = weight.fromAttribute(weights, geo.pointKeys)
  return target(
    t.key,
    geo,
    mapDeltas(t, (v, i, k) => mul(v, w[geo.pointKeys[k === 'positions' ? i : geo.corners[i]]])),
  )
}
/** Reflect deltas using reciprocal point and corner pairs. */
function mirror(normal: Vector, pairs: Readonly<Record<string, string>>, t: Target) {
  const n = unit(vector(normal))
  return target(
    t.key,
    t.geometry,
    mapDeltas(t, (_, i, k) => {
      const labels = k === 'positions' ? t.geometry.pointKeys : t.geometry.cornerKeys
      const key = labels[i],
        other = pairs[key]
      if (!Object.hasOwn(pairs, key) || pairs[other] !== key || !labels.includes(other))
        reject('morph.pair', key)
      const v = t.deltas[k]![labels.indexOf(other)]
      return sub(v, mul(n, 2 * dot(v, n)))
    }),
  )
}
/** Transfer point deltas and corner directions using validated source triangles. */
function transfer(map: Correspondence, t: Target) {
  sameSource(map.from, t.geometry)
  if (t.geometry.space !== map.to.space || t.geometry.stage !== map.to.stage) reject('animation.stage')
  const positions = t.deltas.positions
  const table =
    positions &&
    geometry.transfer(Object.fromEntries(map.from.pointKeys.map((k, i) => [k, positions[i]])), map)
  return {
    value: target(t.key, map.to, {
      ...(table && { positions: map.to.pointKeys.map((k) => table[k]) }),
      ...(t.deltas.normals && { normals: geometry.transferCorners(t.deltas.normals, map) }),
      ...(t.deltas.tangents && { tangents: geometry.transferCorners(t.deltas.tangents, map) }),
    }),
    lost: map.lost,
  }
}
/** Pack float32 XYZ deltas in channel order and measure position and frame errors at full strength. */
function compress(codec: 'float32', tolerance: number, t: Target, angleTolerance = Math.PI) {
  if (
    codec !== 'float32' ||
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    !Number.isFinite(angleTolerance) ||
    angleTolerance < 0
  )
    reject('morph.codec')
  let error = 0,
    positionError = 0,
    angleError = 0
  const values: number[] = [],
    offsets: Partial<Record<keyof Deltas, number>> = {}
  const data = mapDeltas(t, (v, _, channel) => {
    const p = v.map(Math.fround)
    const deviation = Math.hypot(...sub(v, p))
    error = Math.max(error, deviation)
    if (channel === 'positions') positionError = Math.max(positionError, deviation)
    offsets[channel] ??= values.length
    values.push(...p)
    return p
  })
  if (error > tolerance) reject('morph.error')
  const value = target(t.key, t.geometry, data)
  const actual = applyDelta(value.deltas, t.geometry),
    expected = applyDelta(t.deltas, t.geometry)
  for (const channel of ['normals', 'tangents'] as const) {
    const directions = expected[channel]
    directions?.forEach((direction, i) => {
      const a = direction.slice(0, 3),
        b = actual[channel]![i].slice(0, 3)
      angleError = Math.max(angleError, Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)))
    })
  }
  if (angleError > angleTolerance) reject('morph.angleError')
  return { value, codec, error, positionError, angleError, data: Float32Array.from(values), offsets }
}
export type ResidualModel = Readonly<{
  revision: string
  geometry: Geometry
  features: readonly string[]
  weights: Vectors
  bias?: Vector
}>
export type ResidualFeatures = Readonly<{
  modelRevision: string
  values: Readonly<Record<string, number>>
}>
/** Evaluate a linear residual model on its trained surface and feature revision. */
export function predictResidual(features: ResidualFeatures, model: ResidualModel, geo: Geometry) {
  sameSource(geo, model.geometry)
  if (geo.space !== model.geometry.space || geo.stage !== model.geometry.stage) reject('animation.stage')
  if (!model.revision || features.modelRevision !== model.revision) reject('morph.modelRevision')
  const names = domain(model.features)
  if (
    !names.length ||
    names.length !== Object.keys(features.values).length ||
    names.some((k) => !Object.hasOwn(features.values, k))
  )
    reject('morph.dimension')
  const values = vector(
    names.map((n) => features.values[n]),
    names.length,
  )
  const count = geo.positions.length * 3
  if (model.weights.length !== count) reject('morph.dimension')
  const bias = model.bias ? vector(model.bias, count) : Array<number>(count).fill(0)
  const flat = model.weights.map((row, i) => dot(vector(row, names.length), values) + bias[i])
  const t = target('residual/' + model.revision, geo, {
    positions: geo.positions.map((_, i) => flat.slice(i * 3, i * 3 + 3)),
  })
  return { ...t, modelRevision: model.revision }
}
/** Associate a driver channel with a correction in its authored stage. */
function corrective(driver: string, t: Target) {
  if (!driver) reject('morph.driver')
  return { driver, target: t }
}
/**
 * Capture one bind-space pose for weighted replay with deform.morph.
 * @param key - Nonempty target name, unique among targets replayed together.
 * @param base - Original bind geometry with stable point, face and corner keys.
 * @param result - Matching bind sample with unchanged UVs, winding, channel presence and tangent handedness.
 * @returns A target or a diagnostic if the sample cannot be represented by point and direction deltas.
 */
function capture(key: string, base: Geometry, result: Geometry) {
  return attempt(() => {
    if (base.stage !== 'bind' || result.stage !== 'bind') fail('animation.stage')
    sameSource(base, result)
    if (
      base.winding.some((v, i) => v !== result.winding[i]) ||
      base.tangents?.some((v, i) => v[3] !== result.tangents?.[i]?.[3]) ||
      !!base.normals !== !!result.normals ||
      !!base.tangents !== !!result.tangents ||
      JSON.stringify(base.uv) !== JSON.stringify(result.uv)
    )
      fail('morph.captureUnsupported')
    return target(key, base, delta(base, result))
  })
}
/** Create and combine shape deltas with source identity checks. */
export const morph = {
  compile,
  sites,
  bridge,
  offset,
  capture,
  target,
  validate,
  delta,
  blend,
  interpolate,
  inBetween,
  mask,
  mirror,
  transfer,
  compress,
  corrective,
}
