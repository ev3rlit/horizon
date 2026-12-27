/** @module Rigid camera frames in metres, Y up, looking down local negative Z. */
import type { Pose as WorldPose } from '../world.js'
import { fail, ok, type Result } from '../cinematic/result.js'

export type Vec3 = readonly [number, number, number]
export type Quat = readonly [number, number, number, number]
export type Frame = Readonly<{ position: Vec3; rotation: Quat }>
export type Lens = Readonly<
  { nearM: number; farM: number } & (
    { kind: 'perspective'; verticalRad: number } | { kind: 'orthographic'; heightM: number }
  )
>
export type Pose = Frame & { readonly lens: Lens }
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
export const length = (a: Vec3) => Math.hypot(...a)
export const unit = (a: Vec3): Vec3 => mul(a, 1 / length(a))
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const lerp = (a: Vec3, b: Vec3, t: number) => add(a, mul(sub(b, a), t))
export const isVec = (p: unknown): p is Vec3 =>
  Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
export const isUnit = (q: unknown): q is Quat =>
  Array.isArray(q) && q.length === 4 && q.every(Number.isFinite) && Math.abs(Math.hypot(...q) - 1) < 1e-6
const normalized = (x: number, y: number, z: number, w: number): Quat => {
  const d = Math.hypot(x, y, z, w)
  return [x / d, y / d, z / d, w / d]
}
export const rotate = (q: Quat, v: Vec3): Vec3 => {
  const a: Vec3 = [q[0], q[1], q[2]]
  const b = cross(a, v)
  return add(v, mul(add(mul(b, q[3]), cross(a, b)), 2))
}
export const local = (frame: Frame, p: Vec3): Vec3 => {
  const [x, y, z, w] = frame.rotation
  return rotate([-x, -y, -z, w], sub(p, frame.position))
}
export const world = (frame: Frame, p: Vec3): Vec3 => add(frame.position, rotate(frame.rotation, p))

/** Compose parent and socket transforms in that order; both rotations must be unit quaternions. */
export function attach(parent: Frame, child: Frame): Frame {
  const [x, y, z, w] = parent.rotation,
    [i, j, k, l] = child.rotation
  return {
    position: world(parent, child.position),
    rotation: normalized(
      w * i + x * l + y * k - z * j,
      w * j + y * l + z * i - x * k,
      w * k + z * l + x * j - y * i,
      w * l - x * i - y * j - z * k,
    ),
  }
}

/** Return the shortest-arc spherical interpolation of two unit rotations. */
export function slerp(a: Quat, b: Quat, t: number): Quat {
  const cos = a.reduce((s, x, i) => s + x * b[i], 0)
  const angle = Math.acos(Math.min(1, Math.abs(cos)))
  const u = angle < 1e-7 ? 1 - t : Math.sin((1 - t) * angle) / Math.sin(angle)
  const v = (angle < 1e-7 ? t : Math.sin(t * angle) / Math.sin(angle)) * (cos < 0 ? -1 : 1)
  return normalized(a[0] * u + b[0] * v, a[1] * u + b[1] * v, a[2] * u + b[2] * v, a[3] * u + b[3] * v)
}

/** Aim along the negative Z axis. At a pole select the least aligned fallback axis. */
export function lookAt(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Result<Quat> {
  if (![eye, target, up].every(isVec) || length(sub(eye, target)) < 1e-9 || length(up) < 1e-9)
    return fail('pose', ['target'])
  const z = unit(sub(eye, target))
  let side = cross(up, z)
  if (length(side) < 1e-7) side = cross(Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1], z)
  const x = unit(side),
    y = cross(z, x)
  const t = x[0] + y[1] + z[2]
  if (t > 0) return ok(normalized(y[2] - z[1], z[0] - x[2], x[1] - y[0], 1 + t))
  if (x[0] >= y[1] && x[0] >= z[2])
    return ok(normalized(1 + x[0] - y[1] - z[2], x[1] + y[0], z[0] + x[2], y[2] - z[1]))
  if (y[1] >= z[2]) return ok(normalized(x[1] + y[0], 1 + y[1] - x[0] - z[2], y[2] + z[1], z[0] - x[2]))
  return ok(normalized(z[0] + x[2], y[2] + z[1], 1 + z[2] - x[0] - y[1], x[1] - y[0]))
}

/** Transport the previous up vector along the shortest great-circle arc.
 * At antipodal directions the previous up vector picks a stable turning axis. */
export function transportedUp(previous: Quat, eye: Vec3, target: Vec3): Vec3 {
  const up = rotate(previous, [0, 1, 0])
  const forward = rotate(previous, [0, 0, -1])
  const delta = sub(target, eye)
  if (length(delta) < 1e-9) return up
  const next = unit(delta)
  const axis = cross(forward, next)
  const w = 1 + dot(forward, next)
  return w < 1e-9 ? up : rotate(normalized(...axis, w), up)
}

/** Declare a vertical field of view in radians. */
export function perspective(verticalRad: number, nearM = 0.1, farM = 1000) {
  return { kind: 'perspective', verticalRad, nearM, farM } as const
}
/** Declare an orthographic view height in metres. */
export function orthographic(heightM: number, nearM = 0.1, farM = 1000) {
  return { kind: 'orthographic', heightM, nearM, farM } as const
}
/** Convert a sensor/focal length pair in mm; reject contradictory authored angles. */
export function physicalLens(sensorMm: number, focalMm: number, verticalRad?: number): Result<Lens> {
  const value = 2 * Math.atan(sensorMm / (2 * focalMm))
  if (
    ![sensorMm, focalMm].every((x) => Number.isFinite(x) && x > 0) ||
    (verticalRad !== undefined && !(Math.abs(verticalRad - value) <= 1e-8))
  )
    return fail('projection', ['verticalRad'])
  return ok(perspective(value))
}
/** Pull focus at constant diopter speed. Inputs and output are in metres. */
export function focusDistance(a: number, b: number, t: number): Result<number> {
  if (![a, b].every((x) => Number.isFinite(x) && x > 0) || !(t >= 0 && t <= 1))
    return fail('projection', ['focus'])
  return ok(1 / ((1 - t) / a + t / b))
}
/** Compute the thin-lens circle of confusion diameter on the sensor in mm. */
export function blurDiameter(
  focalMm: number,
  fStop: number,
  focusM: number,
  depthM: number,
): Result<number> {
  if (
    ![focalMm, fStop, focusM, depthM].every((x) => Number.isFinite(x) && x > 0) ||
    focusM * 1000 <= focalMm
  )
    return fail('projection', ['focus'])
  return ok((focalMm ** 2 * Math.abs(depthM - focusM)) / (fStop * depthM * (focusM * 1000 - focalMm)))
}
export const validLens = (lens: Lens) =>
  lens &&
  Number.isFinite(lens.nearM) &&
  lens.nearM > 0 &&
  Number.isFinite(lens.farM) &&
  lens.farM > lens.nearM &&
  (lens.kind === 'perspective'
    ? Number.isFinite(lens.verticalRad) && lens.verticalRad > 0 && lens.verticalRad < Math.PI
    : lens.kind === 'orthographic' && lens.heightM > 0 && Number.isFinite(lens.heightM))
export const validPose = (pose: Pose) =>
  !!pose && isVec(pose.position) && isUnit(pose.rotation) && validLens(pose.lens)
export const viewHeight = (lens: Lens, depth: number) =>
  lens.kind === 'orthographic' ? lens.heightM : 2 * depth * Math.tan(lens.verticalRad / 2)
/** Project one world point to top-left display pixels. Depth is forward distance, deviceDepth is reversed. */
export function project(
  pose: Pose,
  point: Vec3,
  width: number,
  height: number,
): Result<{ x: number; y: number; depth: number; deviceDepth: number; visible: boolean }> {
  if (!validPose(pose) || !isVec(point) || ![width, height].every((x) => Number.isFinite(x) && x > 0))
    return fail('projection')
  const [x, y, z] = local(pose, point)
  const depth = -z,
    lens = pose.lens
  if (!(depth > 0)) return fail('projection', ['depth'])
  const scale = height / viewHeight(lens, depth)
  const u = width / 2 + x * scale,
    v = height / 2 - y * scale
  const deviceDepth =
    lens.kind === 'orthographic' ? (lens.farM - depth) / (lens.farM - lens.nearM) : lens.nearM / depth
  return ok({
    x: u,
    y: v,
    depth,
    deviceDepth,
    visible: u >= 0 && u <= width && v >= 0 && v <= height && depth >= lens.nearM && depth <= lens.farM,
  })
}
/** Return a world ray at a pixel. Orthographic rays share a direction and have distinct origins. */
export function ray(
  pose: Pose,
  x: number,
  y: number,
  width: number,
  height: number,
): Result<{ origin: Vec3; direction: Vec3 }> {
  if (!validPose(pose) || ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
    return fail('projection')
  const scale = viewHeight(pose.lens, 1) / height
  const dx = (x - width / 2) * scale,
    dy = (height / 2 - y) * scale
  return pose.lens.kind === 'orthographic'
    ? ok({ origin: world(pose, [dx, dy, 0]), direction: rotate(pose.rotation, [0, 0, -1]) })
    : ok({ origin: pose.position, direction: rotate(pose.rotation, unit([dx, dy, -1])) })
}
/** Hold a point on an explicit plane under the cursor while changing lens magnification. */
export function zoomAt(
  pose: Pose,
  lens: Lens,
  pixel: readonly [number, number],
  size: readonly [number, number],
  plane: { point: Vec3; normal: Vec3 },
): Result<Pose> {
  if (lens.kind !== pose.lens.kind || !isVec(plane.point) || !isVec(plane.normal))
    return fail('projection')
  const hit = (p: Pose) => {
    const r = ray(p, ...pixel, ...size)
    if (!r.ok) return
    const { origin, direction } = r.value
    const k = dot(plane.normal, direction)
    if (Math.abs(k) < 1e-9) return
    const t = dot(sub(plane.point, origin), plane.normal) / k
    if (t >= 0) return add(origin, mul(direction, t))
  }
  const a = hit(pose),
    b = hit({ ...pose, lens })
  return a && b
    ? ok({ ...pose, lens, position: add(pose.position, sub(a, b)) })
    : fail('projection', ['plane'])
}
/** Set apparent height through a lens change or a forward dolly. Orthographic dollies cannot resize subjects. */
export function frameHeight(
  pose: Pose,
  target: Vec3,
  metres: number,
  pixels: number,
  outputHeight: number,
  axis: 'dolly' | 'lens',
): Result<Pose> {
  if (
    !validPose(pose) ||
    !isVec(target) ||
    ![metres, pixels, outputHeight].every((x) => Number.isFinite(x) && x > 0)
  )
    return fail('projection')
  const depth = -local(pose, target)[2],
    span = (metres * outputHeight) / pixels
  const { lens } = pose
  if (depth <= 0 || !Number.isFinite(span)) return fail('projection')
  if (axis === 'dolly') {
    if (lens.kind === 'orthographic') return fail('projection', ['dolly'])
    const next = span / viewHeight(lens, 1)
    if (next < lens.nearM || next > lens.farM) return fail('projection', ['depth'])
    return ok({ ...pose, position: world(pose, [0, 0, next - depth]) })
  }
  const next =
    lens.kind === 'orthographic'
      ? orthographic(span, lens.nearM, lens.farM)
      : perspective(2 * Math.atan(span / (2 * depth)), lens.nearM, lens.farM)
  return validLens(next) ? ok({ ...pose, lens: next }) : fail('projection')
}
/**
 * Convert a sampled world camera's vertical degrees and eye/target to a Y-up pose.
 * Pass the result of cameraAt(keys, seconds) to preserve the world's key interpolation.
 */
export function fromWorldPose(pose: WorldPose, nearM = 0.1, farM = 1000): Result<Pose> {
  if (!pose || !Number.isFinite(pose.fov)) return fail('projection', ['fov'])
  const lens = perspective((pose.fov * Math.PI) / 180, nearM, farM)
  if (!validLens(lens)) return fail('projection', ['lens'])
  const aim = lookAt(pose.eye, pose.target)
  if (!aim.ok) return aim
  return ok({ position: [...pose.eye], rotation: aim.value, lens })
}

/** Convert the typed lens to the renderer's camera descriptor. */
export function toRenderCamera({ position, rotation, lens }: Pose) {
  const frame = { position, rotation, near: lens.nearM }
  return lens.kind === 'perspective'
    ? { ...frame, fov: lens.verticalRad }
    : { ...frame, projection: 'orthographic' as const, height: lens.heightM, far: lens.farM }
}
/** Interpolate a same-projection pose. Call solve on the result before showing it. */
export function blend(a: Pose, b: Pose, t: number): Result<Pose> {
  if (!validPose(a) || !validPose(b) || !(t >= 0 && t <= 1) || a.lens.kind !== b.lens.kind)
    return fail('projection')
  const near = a.lens.nearM * (1 - t) + b.lens.nearM * t,
    far = a.lens.farM * (1 - t) + b.lens.farM * t
  const height = viewHeight(a.lens, 1) * (1 - t) + viewHeight(b.lens, 1) * t
  const lens =
    a.lens.kind === 'perspective'
      ? perspective(2 * Math.atan(height / 2), near, far)
      : orthographic(height, near, far)
  return ok({
    position: lerp(a.position, b.position, t),
    rotation: slerp(a.rotation, b.rotation, t),
    lens,
  })
}
