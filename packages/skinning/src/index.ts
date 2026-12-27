/** CPU reference skinning on keyed source geometry. @module */
import {
  affine,
  add,
  applyCorrections,
  type Correction,
  bounds,
  dot,
  mul,
  sub,
  domain,
  reject,
  sameSource,
  transformSurface,
  resurface,
  type Vector,
  type Geometry,
  type Version,
  type Correspondence,
} from 'everlight-engine/geometry'
import { transform, quat, type Mat4, type Vec3, type Quat } from 'everlight-engine/spatial'
import { editing, pack, type Rows } from './weights.js'
import { generate } from './generate.js'
export type { Seed, SeedPoint, BoneSegment, Grid } from './generate.js'
export type { Rows, Draft, Influence } from './weights.js'

export type Globals = Readonly<Record<string, Mat4>>
export type BindOptions = Readonly<{
  inverseBind?: readonly Mat4[]
  skeleton?: string
  revision?: Version
  weightsRevision?: Version
  space?: string
}>
export type Binding = Readonly<{
  geometry: Geometry
  jointKeys: readonly string[]
  rows: Rows
  inverseBind: readonly Mat4[]
  table: ReturnType<typeof pack>
  revision: Version
  skeleton: string
  weightsRevision: Version
  space: string
}>
export type SkinMethod = 'lbs' | 'dqs' | 'auto' | { hybrid: readonly number[] }
/** Compute inverse rest transforms in palette order relative to the mesh basis. */
function inverseBind(
  bind: Globals,
  basis: Mat4 = transform.identity(),
  order = Object.keys(bind),
): readonly Mat4[] {
  affine(basis)
  return domain(order).map((key) => {
    if (!Object.hasOwn(bind, key)) reject('skin.joint', key)
    affine(bind[key])
    return transform.compose(transform.inverse(bind[key]), basis)
  })
}
/** Validate all influences on unsampled bind geometry. Missing inverse binds default to identity. */
function bind(
  geometry: Geometry,
  jointKeys: readonly string[],
  rows: Rows,
  options: BindOptions = {},
): Binding {
  if (geometry.stage !== 'bind' || geometry.sample) reject('animation.stage')
  const draft = editing.define(geometry, jointKeys, rows)
  const table = pack(geometry, jointKeys, rows)
  const inverse = options.inverseBind ?? jointKeys.map(() => transform.identity())
  if (inverse.length !== jointKeys.length) reject('skin.palette')
  const matrices = inverse.map((m) => {
    affine(m)
    return Object.freeze([...m])
  })
  return Object.freeze({
    ...draft,
    table,
    inverseBind: Object.freeze(matrices),
    revision: options.revision ?? 1,
    weightsRevision: options.weightsRevision ?? 1,
    skeleton: options.skeleton ?? 'skeleton',
    space: options.space ?? 'skeleton',
  })
}
/** Multiply current global transforms by inverse binds in palette order. */
function palette(binding: Binding, globals: Globals): readonly Mat4[] {
  return binding.jointKeys.map((k, i) => {
    if (!Object.hasOwn(globals, k)) reject('skin.joint', k)
    const m = transform.compose(globals[k], binding.inverseBind[i])
    affine(m)
    return m
  })
}
function validate(binding: Binding, geo: Geometry) {
  if (geo.stage !== 'bind' || geo.space !== binding.geometry.space) reject('animation.stage')
  sameSource(binding.geometry, geo)
}
function linear(matrices: readonly Mat4[], binding: Binding, index: number): Mat4 {
  const { offsets, joints, values } = binding.table
  const m = Array<number>(16).fill(0)
  for (let i = offsets[index]; i < offsets[index + 1]; i++) {
    const matrix = matrices[joints[i]]
    for (let j = 0; j < 15; j++) m[j] += matrix[j] * values[i]
  }
  m[15] = 1
  return m
}
// Raw Hamilton product. Dual parts and pure translations are not unit rotations.
function product([x, y, z, w]: Vector, [a, b, c, d]: Vector) {
  return [
    w * a + x * d + y * c - z * b,
    w * b + y * d + z * a - x * c,
    w * c + z * d + x * b - y * a,
    w * d - x * a - y * b - z * c,
  ]
}
function dual(m: Mat4) {
  const q = quat.fromMatrix(m)
  const d = mul(product([m[12], m[13], m[14], 0], q), 0.5)
  return { q, d }
}
function blendDual(qs: readonly ReturnType<typeof dual>[], binding: Binding, index: number) {
  const { offsets, joints, values } = binding.table
  const begin = offsets[index],
    end = offsets[index + 1]
  let strongest = begin
  for (let j = begin + 1; j < end; j++) if (values[j] > values[strongest]) strongest = j
  const ref = qs[joints[strongest]].q
  let r = [0, 0, 0, 0],
    d = [0, 0, 0, 0]
  for (let j = begin; j < end; j++) {
    const pair = qs[joints[j]],
      w = values[j] * (dot(ref, pair.q) < 0 ? -1 : 1)
    r = add(r, mul(pair.q, w))
    d = add(d, mul(pair.d, w))
  }
  const n = Math.hypot(...r)
  if (n <= 1e-12) reject('skin.dual', index)
  const q = mul(r, 1 / n) as unknown as Quat
  d = mul(d, 1 / n)
  d = sub(d, mul(q, dot(d, q)))
  const t = mul(product(d, [-q[0], -q[1], -q[2], q[3]]), 2)
  return transform.trs(t.slice(0, 3) as unknown as Vec3, q, [1, 1, 1])
}
/** Transform points and directions with weighted affine matrices, rejecting singular blends. */
function linearBlend(matrices: readonly Mat4[], binding: Binding, geo: Geometry) {
  validate(binding, geo)
  if (matrices.length !== binding.jointKeys.length) reject('skin.palette')
  matrices.forEach(affine)
  return transformSurface(
    geo,
    geo.pointKeys.map((_, i) => linear(matrices, binding, i)),
    'skeleton',
    binding.space,
  )
}
/** Blend rigid transforms in the quaternion hemisphere of the strongest influence. */
function dualQuaternion(matrices: readonly Mat4[], binding: Binding, geo: Geometry) {
  validate(binding, geo)
  if (matrices.length !== binding.jointKeys.length) reject('skin.palette')
  const qs = matrices.map(dual)
  return transformSurface(
    geo,
    geo.pointKeys.map((_, i) => blendDual(qs, binding, i)),
    'skeleton',
    binding.space,
  )
}
/** Interpolate compatible LBS and DQS positions by point and rebuild directions. */
function hybrid(map: readonly number[], lbs: Geometry, dqs: Geometry) {
  sameSource(lbs, dqs)
  if (lbs.stage !== 'skeleton' || dqs.stage !== lbs.stage || dqs.space !== lbs.space)
    reject('animation.stage')
  if (map.length !== lbs.positions.length || map.some((h) => !Number.isFinite(h) || h < 0 || h > 1))
    reject('skin.hybrid')
  return resurface(
    lbs,
    lbs.positions.map((p, i) => add(mul(p, 1 - map[i]), mul(dqs.positions[i], map[i]))),
  )
}
/** Skin a bind-space surface once. Only auto mode allows a nonrigid palette to fall back to LBS. */
function apply(binding: Binding, globals: Globals, method: SkinMethod, geo: Geometry): Geometry {
  validate(binding, geo)
  const matrices = palette(binding, globals)
  if (method === 'lbs') return linearBlend(matrices, binding, geo)
  if (method === 'dqs') return dualQuaternion(matrices, binding, geo)
  if (method === 'auto') {
    try {
      return Object.freeze({ ...dualQuaternion(matrices, binding, geo), method: 'dqs' })
    } catch (error) {
      if ((error as { data?: { code: string } }).data?.code !== 'spatial.nonRigid') throw error
      return Object.freeze({
        ...linearBlend(matrices, binding, geo),
        method: 'lbs',
        fallback: 'spatial.nonRigid',
      })
    }
  }
  if (!method || typeof method !== 'object' || !Array.isArray(method.hybrid)) reject('skin.method')
  const h = method.hybrid
  if (h.every((w) => w === 0) && h.length === geo.pointKeys.length)
    return linearBlend(matrices, binding, geo)
  const dqs = dualQuaternion(matrices, binding, geo)
  const lbs = transformSurface(
    geo,
    geo.pointKeys.map((_, i) => (h[i] === 1 ? transform.identity() : linear(matrices, binding, i))),
    'skeleton',
    binding.space,
  )
  return hybrid(h, lbs, dqs)
}
/** Validate a replacement binding revision and report removed joints. */
function rebind(
  changes: Partial<BindOptions> & { geometry?: Geometry; jointKeys?: readonly string[]; rows?: Rows },
  binding: Binding,
) {
  const next = changes.jointKeys ?? binding.jointKeys
  if (
    !changes.inverseBind &&
    (next.length !== binding.jointKeys.length ||
      next.some((k, i) => binding.jointKeys[i] !== k) ||
      (changes.skeleton && changes.skeleton !== binding.skeleton))
  )
    reject('skin.palette')
  const revision =
    changes.revision ??
    (typeof binding.revision === 'number' ? binding.revision + 1 : binding.revision + '+')
  if (revision === binding.revision) reject('skin.revision')
  const value = bind(changes.geometry ?? binding.geometry, next, changes.rows ?? binding.rows, {
    ...binding,
    ...changes,
    revision,
  })
  return { value, lost: binding.jointKeys.filter((k) => !next.includes(k)) }
}
/** Interpolate influences and bind the new surface using explicit parent correspondences. */
function transfer(
  map: Correspondence,
  next: Geometry,
  binding: Binding,
  choose: Readonly<Record<string, string>> = {},
) {
  sameSource(next, map.to)
  const result = editing.transfer(map, binding, choose)
  return { value: rebind({ geometry: next, rows: result.value.rows }, binding).value, lost: result.lost }
}
/** Return the reference surface and discarded influences. */
function unbind(binding: Binding) {
  return { geometry: binding.geometry, lost: binding.rows }
}
/** Apply linear skinning by default or select a blend method explicitly. */
function skinSurface(binding: Binding, globals: Globals, geo: Geometry): Geometry
/** Apply linear skinning by default or select a blend method explicitly. */
function skinSurface(binding: Binding, globals: Globals, method: SkinMethod, geo: Geometry): Geometry
/** Apply linear skinning by default or select a blend method explicitly. */
function skinSurface(binding: Binding, globals: Globals, method: SkinMethod | Geometry, geo?: Geometry) {
  return geo
    ? apply(binding, globals, method as SkinMethod, geo)
    : apply(binding, globals, 'lbs', method as Geometry)
}
/** Apply one driver-scaled correction in its original surface stage. */
function corrective(driver: Readonly<Record<string, number>>, fix: Correction, geo: Geometry) {
  return applyCorrections([fix], driver, geo)
}
/** Prune unlocked influences, rebind a new revision and measure maximum LBS displacement over the supplied global poses. */
function reduceInfluences(count: number, binding: Binding, samples: readonly Globals[] = []) {
  const { value: draft, lost, mass } = editing.prune(count, binding)
  const rows = editing.normalize([], draft)
  const weightsRevision =
    typeof binding.weightsRevision === 'number'
      ? binding.weightsRevision + 1
      : binding.weightsRevision + '+'
  const { value } = rebind({ rows, weightsRevision }, binding)
  let maxError = 0
  for (const globals of samples) {
    const original = apply(binding, globals, 'lbs', binding.geometry)
    const reduced = apply(value, globals, 'lbs', value.geometry)
    for (let i = 0; i < original.positions.length; i++)
      maxError = Math.max(maxError, Math.hypot(...sub(original.positions[i], reduced.positions[i])))
  }
  return { value, lost, mass, samples: samples.length, maxError: samples.length ? maxError : null }
}
/** Bind source points to joint palettes and evaluate CPU skinning methods. */
export const skin = {
  reduceInfluences,
  bind,
  corrective,
  unbind,
  rebind,
  inverseBind,
  palette,
  linearBlend,
  dualQuaternion,
  hybrid,
  apply,
  bounds,
  transfer,
  /** Generate and edit named skin influences before validating the final binding. */
  weights: { ...editing, ...generate },
}
/** Deform a surface from global joint transforms. */
export const deform = { skin: skinSurface }
