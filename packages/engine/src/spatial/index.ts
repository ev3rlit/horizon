/** Column-major affine maps, right-handed frames and unit XYZW rotations. @module */
import { Euler, Matrix4, Quaternion, Vector3 } from './math.js'
import { EngineFault, issue } from '../result.js'
import { spaceSchema, type Space } from '../space.js'

type EulerOrder = 'XYZ' | 'XZY' | 'YXZ' | 'YZX' | 'ZXY' | 'ZYX'
export type Vec3 = readonly [number, number, number]
export type Quat = readonly [number, number, number, number]
export type Mat4 = readonly number[]
export type TRS = Readonly<{ translation: Vec3; rotation: Quat; scale: Vec3 }>
export type Plane = Readonly<{ normal: Vec3; offset: number }>
export type FrameKey = Space & Readonly<{ basis: string; originRevision: number; role: string }>
export type FrameMap = Readonly<{ from: FrameKey; to: FrameKey; matrix: Mat4 }>

/** Reject invalid kernel inputs with a structured, source-addressable issue. */
export function requireSpatial(
  ok: unknown,
  code = 'spatial.invalid',
  ...path: (string | number)[]
): asserts ok {
  if (!ok) throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path }))
}
function finite(xs: readonly number[], n: number) {
  requireSpatial(xs.length === n && Array.from(xs).every(Number.isFinite), 'math.nonFinite')
}
function vec(v: Vec3) {
  finite(v, 3)
  return new Vector3(...v)
}
function unit(v: Vec3) {
  const p = vec(v)
  requireSpatial(p.lengthSq() > 0 && Number.isFinite(p.lengthSq()), 'spatial.zeroAxis')
  return p.normalize()
}
/** Normalize a finite, nonzero XYZW quaternion. */
function normalized(q: Quat): Quat {
  finite(q, 4)
  const r = Math.hypot(...q)
  requireSpatial(r > 0 && Number.isFinite(r), 'spatial.zeroQuaternion')
  return [q[0] / r, q[1] / r, q[2] / r, q[3] / r]
}
function rotation(q: Quat) {
  finite(q, 4)
  requireSpatial(Math.abs(Math.hypot(...q) - 1) <= 1e-8, 'spatial.unitRotation')
  return new Quaternion(...q).normalize()
}
function mat(m: Mat4) {
  finite(m, 16)
  requireSpatial(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1, 'spatial.affine')
  return new Matrix4().fromArray(m)
}
function matrix(m: Matrix4): Mat4 {
  const out = m.toArray()
  finite(out, 16)
  return out
}
function out(v: Vector3): Vec3 {
  const x = v.toArray()
  finite(x, 3)
  return x
}
/** Measure the shortest rotation angle in radians. Opposite quaternion signs are equivalent. */
function angle(q: Quat, r: Quat) {
  return 2 * Math.acos(Math.min(1, Math.abs(rotation(q).dot(rotation(r)))))
}
/** Choose the quaternion sign for the shortest arc, breaking half-turn ties in relative XYZ order. */
function align(q: Quaternion, r: Quaternion) {
  const d = q.dot(r)
  const relative = q.clone().invert().multiply(r)
  if (d < 0 || (d === 0 && (relative.x || relative.y || relative.z) < 0)) r.set(-r.x, -r.y, -r.z, -r.w)
  return r
}
/** Interpolate aligned unit quaternions, falling back to a normalized linear blend at small angles. */
function interpolate(a: Quat, b: Quat, t: number, linear = false): Quat {
  finite([t], 1)
  const q = rotation(a),
    r = align(q, rotation(b))
  if (linear || q.dot(r) >= 1 - 1e-8)
    return normalized([
      q.x + t * (r.x - q.x),
      q.y + t * (r.y - q.y),
      q.z + t * (r.z - q.z),
      q.w + t * (r.w - q.w),
    ])
  return normalized(q.slerp(r, t).toArray())
}
/** Align two directions by the shortest arc. Opposite directions require a pole off the source axis. */
function fromTo(from: Vec3, to: Vec3, pole?: Vec3): Quat {
  const a = unit(from),
    b = unit(to)
  if (a.dot(b) < -1 + 1e-14) {
    requireSpatial(pole, 'spatial.antipodal')
    const axis = vec(pole).projectOnPlane(a)
    requireSpatial(axis.lengthSq() > 1e-24, 'spatial.pole')
    return [...out(axis.normalize()), 0]
  }
  return new Quaternion().setFromUnitVectors(a, b).toArray()
}
/** Read a rotation from an affine matrix. Reject scale, shear and reflection. */
function fromMatrix(m: Mat4): Quat {
  const a = mat(m)
  const basis = [0, 1, 2].map((i) => new Vector3().setFromMatrixColumn(a, i))
  requireSpatial(
    Math.abs(a.determinant() - 1) <= 1e-8 &&
      basis.every((v, i) => basis.every((u, j) => Math.abs(u.dot(v) - Number(i === j)) <= 1e-8)),
    'spatial.nonRigid',
  )
  return normalized(new Quaternion().setFromRotationMatrix(a).toArray())
}
/** Split a rotation into swing and axial twist. An indeterminate twist is rejected. */
function swingTwist(axis: Vec3, q: Quat): { swing: Quat; twist: Quat } {
  const u = unit(axis)
  rotation(q)
  const d = u.dot(new Vector3(q[0], q[1], q[2]))
  const twist = normalized([u.x * d, u.y * d, u.z * d, q[3]])
  return { swing: rotation(q).multiply(rotation(twist).invert()).toArray(), twist }
}
/** Average rotations in a reference hemisphere. Nonnegative weights must have positive total. */
function average(qs: readonly Quat[], weights: readonly number[], ref: Quat): Quat {
  requireSpatial(
    qs.length > 0 &&
      qs.length === weights.length &&
      weights.every((x) => Number.isFinite(x) && x >= 0) &&
      weights.some((x) => x > 0),
    'spatial.weights',
  )
  const r = rotation(ref)
  const sum = [0, 0, 0, 0] as [number, number, number, number]
  qs.forEach((q, i) =>
    align(r, rotation(q))
      .toArray()
      .forEach((v, j) => (sum[j] += weights[i] * v)),
  )
  return normalized(sum)
}
/** Rotations use radians. Multiplication applies the right operand first. */
export const quat = {
  /** Create an identity rotation in XYZW order. */
  identity: (): Quat => [0, 0, 0, 1],
  /** Convert Euler angles in radians to a unit rotation. The default convention is intrinsic. */
  fromEuler: (order: EulerOrder, angles: Vec3, mode: 'intrinsic' | 'extrinsic' = 'intrinsic'): Quat => {
    finite(angles, 3)
    requireSpatial(/^(XYZ|XZY|YXZ|YZX|ZXY|ZYX)$/.test(order), 'spatial.eulerOrder')
    return new Quaternion()
      .setFromEuler(
        new Euler(
          ...angles,
          mode === 'intrinsic' ? order : (order.split('').reverse().join('') as EulerOrder),
        ),
      )
      .toArray()
  },
  /** Rotate around a nonzero axis by the given angle in radians. */
  fromAxisAngle: (axis: Vec3, radians: number): Quat => {
    finite([radians], 1)
    return new Quaternion().setFromAxisAngle(unit(axis), radians).toArray()
  },
  /** Read a rotation from an affine matrix. Reject scale, shear and reflection. */
  fromMatrix,
  /** Align two directions by the shortest arc. Opposite directions require a pole off the source axis. */
  fromTo,
  /** Compose unit rotations, applying the right operand first. */
  multiply: (a: Quat, b: Quat): Quat => rotation(a).multiply(rotation(b)).normalize().toArray(),
  /** Reverse a unit rotation by conjugating its quaternion. */
  inverse: (q: Quat): Quat => rotation(q).invert().toArray(),
  /** Normalize a finite, nonzero XYZW quaternion. */
  normalize: normalized,
  /** Measure the signed dot product of two unit rotations before hemisphere alignment. */
  dot: (a: Quat, b: Quat) => rotation(a).dot(rotation(b)),
  /** Measure the shortest rotation angle in radians. Opposite quaternion signs are equivalent. */
  angle,
  /** Interpolate along the shortest rotation arc with a deterministic half-turn tie break. */
  slerp: (a: Quat, b: Quat, t: number) => interpolate(a, b, t),
  /** Blend hemisphere-aligned components and normalize the result. */
  nlerp: (a: Quat, b: Quat, t: number) => interpolate(a, b, t, true),
  /** Interpolate between two orientations using spherical control rotations. */
  squad: (a: Quat, c0: Quat, c1: Quat, b: Quat, t: number) =>
    interpolate(interpolate(a, b, t), interpolate(c0, c1, t), 2 * t * (1 - t)),
  /** Split a rotation into swing and axial twist. An indeterminate twist is rejected. */
  swingTwist,
  /** Map a unit rotation to its principal half-angle vector. */
  log: (q: Quat): Vec3 => {
    const r = align(new Quaternion(), rotation(q))
    const v = new Vector3(r.x, r.y, r.z)
    return out(v.setLength(Math.atan2(v.length(), r.w)))
  },
  /** Convert a half-angle vector back to a unit rotation. */
  exp: (v: Vec3): Quat => {
    const a = vec(v).length()
    return a === 0 ? [0, 0, 0, 1] : new Quaternion().setFromAxisAngle(unit(v), 2 * a).toArray()
  },
  /** Average rotations in a reference hemisphere. Nonnegative weights must have positive total. */
  average,
  /** Rotate a vector without translating it or changing its length. */
  rotateVector: (q: Quat, v: Vec3) => out(vec(v).applyQuaternion(rotation(q))),
}
/** Compose translation, rotation and scale so that scale acts first on column vectors. */
function trs(t: Vec3, q: Quat, s: Vec3) {
  return matrix(new Matrix4().compose(vec(t), rotation(q), vec(s)))
}
/** Multiply two affine maps, applying the right operand first. */
function compose(a: Mat4, b: Mat4) {
  return matrix(mat(a).multiply(mat(b)))
}
/** Invert a nonsingular affine matrix while keeping the homogeneous row exact. */
function inverse(m: Mat4) {
  const a = mat(m)
  const d = a.determinant()
  requireSpatial(Number.isFinite(d) && d !== 0, 'spatial.singular')
  const inv = a.invert()
  inv.elements[15] = 1
  return matrix(inv)
}
/** Undo parent accumulation without discarding affine shear. */
function relative(parent: Mat4, child: Mat4) {
  return compose(inverse(parent), child)
}
/** Split a nonsingular matrix into TRS and report reconstruction error and the reflection axis. */
function decompose(m: Mat4): TRS & { error: number; reflection: number | null } {
  const a = mat(m),
    t = new Vector3(),
    q = new Quaternion(),
    s = new Vector3()
  const d = a.determinant()
  requireSpatial(d !== 0 && Number.isFinite(d), 'spatial.singular')
  a.decompose(t, q, s)
  const value = { translation: out(t), rotation: normalized(q.toArray()), scale: out(s) }
  const rebuilt = trs(value.translation, value.rotation, value.scale)
  return {
    ...value,
    error: Math.max(...rebuilt.map((v, i) => Math.abs(v - m[i]))),
    reflection: d < 0 ? 0 : null,
  }
}
/** Recover an editable local TRS, rejecting singular or sheared matrices. */
function local(m: Mat4): TRS {
  const { translation, rotation, scale, error } = decompose(m)
  requireSpatial(error <= 1e-8 * Math.max(...scale.map(Math.abs)), 'spatial.shear')
  return { translation, rotation, scale }
}
/** Reflect points across the plane at a signed offset along its normalized normal. */
function reflect({ normal, offset }: Plane) {
  const n = unit(normal)
  finite([offset], 1)
  const a = new Matrix4()
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) a.elements[i * 4 + j] -= 2 * n.getComponent(i) * n.getComponent(j)
  return matrix(a.setPosition(n.multiplyScalar(2 * offset)))
}
/** Build a rigid rotation matrix from a unit XYZW quaternion. */
function fromRotation(q: Quat) {
  return matrix(new Matrix4().makeRotationFromQuaternion(rotation(q)))
}
/** Affine values preserve shear until an explicit conversion to local TRS. */
export const transform = {
  /** Create the column-major affine identity matrix. */
  identity: (): Mat4 => new Matrix4().toArray(),
  /** Build a translation from a displacement in the caller's length unit. */
  translation: (t: Vec3) => matrix(new Matrix4().setPosition(vec(t))),
  /** Build a rigid rotation matrix from a unit XYZW quaternion. */
  rotation: fromRotation,
  /** Build a diagonal scale matrix. A zero factor makes the result singular. */
  scale: (s: Vec3) => matrix(new Matrix4().scale(vec(s))),
  /** Compose translation, rotation and scale so that scale acts first on column vectors. */
  trs,
  /** Multiply affine maps, applying the right operand first and retaining shear. */
  compose,
  /** Invert a finite affine map. A singular linear part is rejected. */
  inverse,
  /** Express a child map relative to an invertible parent map. */
  relative,
  /** Split a nonsingular matrix into TRS and report reconstruction error and the reflection axis. */
  decompose,
  /** Recover an editable local TRS, rejecting singular or sheared matrices. */
  local,
  /** Interpolate TRS components with a shortest-arc rotation. Sheared endpoints are rejected. */
  interpolate: (a: Mat4, b: Mat4, t: number) => {
    const x = local(a),
      y = local(b)
    return trs(
      out(vec(x.translation).lerp(vec(y.translation), t)),
      quat.slerp(x.rotation, y.rotation, t),
      out(vec(x.scale).lerp(vec(y.scale), t)),
    )
  },
  /** Transform a point, including translation. */
  applyPoint: (m: Mat4, p: Vec3) => out(vec(p).applyMatrix4(mat(m))),
  /** Transform a free vector by the linear part only. */
  applyVector: (m: Mat4, p: Vec3) => out(vec(p).applyMatrix4(mat(m).setPosition(0, 0, 0))),
  /** Transform a nonzero normal with the inverse transpose and normalize it. */
  applyNormal: (m: Mat4, n: Vec3) => out(unit(n).transformDirection(mat(inverse(m)).transpose())),
  /** Accumulate a local affine map under a parent map. */
  toGlobal: compose,
  /** Undo parent accumulation without discarding affine shear. */
  toLocal: relative,
  /** Express a map in new input and output bases. The target basis must be invertible. */
  changeBasis: (sourceBasis: Mat4, targetBasis: Mat4, m: Mat4) =>
    compose(inverse(targetBasis), compose(m, sourceBasis)),
  /** Reflect points across the plane at a signed offset along its normalized normal. */
  reflect,
  /** Aim the positive Z axis at a target while preserving the up reference. Parallel up and zero sight lines are invalid. */
  lookAt: (origin: Vec3, target: Vec3, up: Vec3) => {
    const direction = vec(target).sub(vec(origin))
    requireSpatial(direction.cross(unit(up)).lengthSq() > 1e-24, 'spatial.lookAt')
    return matrix(new Matrix4().lookAt(vec(target), vec(origin), vec(up)).setPosition(vec(origin)))
  },
  /** Build a rigid alignment between directions. Supply an axis for a half turn. */
  align: (from: Vec3, to: Vec3, axis?: Vec3) => fromRotation(fromTo(from, to, axis)),
  /** Extract the rotation around an axis from a proper rigid matrix. */
  extractTwist: (axis: Vec3, m: Mat4) => swingTwist(axis, fromMatrix(m)).twist,
}
/** Associate a validated affine map with named source and destination frames. */
function map(from: FrameKey, to: FrameKey, m: Mat4): FrameMap {
  for (const key of [from, to])
    requireSpatial(
      spaceSchema.safeParse({ id: key.id, unit: key.unit }).success &&
        key.basis &&
        key.role &&
        Number.isSafeInteger(key.originRevision) &&
        key.originRevision >= 0,
      'spatial.frame',
    )
  return { from: { ...from }, to: { ...to }, matrix: matrix(mat(m)) }
}
/** Compose only matching intermediate frames, including the origin revision. */
export const frame = {
  /** Associate a validated affine map with named source and destination frames. */
  map,
  /** Compose frame maps only when intermediate units, bases, roles and origin revisions agree. */
  compose: (a: FrameMap, b: FrameMap) => {
    const x = a.from,
      y = b.to
    requireSpatial(
      x.id === y.id &&
        x.unit === y.unit &&
        x.basis === y.basis &&
        x.role === y.role &&
        x.originRevision === y.originRevision,
      'spatial.frameMismatch',
    )
    return map(b.from, a.to, compose(a.matrix, b.matrix))
  },
  /** Reverse a nonsingular map and exchange its source and destination frames. */
  inverse: (x: FrameMap) => map(x.to, x.from, inverse(x.matrix)),
}
