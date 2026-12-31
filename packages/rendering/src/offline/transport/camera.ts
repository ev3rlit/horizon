import { add, dot, normalize, rotate, scaleVector as scale, subtract } from '../../engine'
import type { TraceOptions, Vec3 } from '../types'
import { fail } from '../../ir/fault'

// counter@1. Each address is independent of worker, tile and requested sequence length.
function fmix(word: number) {
  word = Math.imul(word ^ (word >>> 16), 0x85ebca6b)
  word = Math.imul(word ^ (word >>> 13), 0xc2b2ae35)
  return (word ^ (word >>> 16)) >>> 0
}

export function sequenceBase(o: Pick<TraceOptions, 'time' | 'frame' | 'shutter' | 'seed'>) {
  const bits = new DataView(new ArrayBuffer(8))
  bits.setFloat64(0, o.frame === undefined ? o.time : 0, true)
  return [
    o.frame ?? 0xffffffff,
    bits.getUint32(0, true),
    bits.getUint32(4, true),
    o.shutter ?? 0,
  ].reduce((key, word) => fmix(key ^ word), fmix(o.seed))
}
export function makeSequence(o: TraceOptions) {
  const key = sequenceBase(o)
  return (x: number, y: number, path: number) => fmix(fmix(fmix(key ^ x) ^ y) ^ path)
}
export const scatterKey = (path: number, depth: number, pass = 0) => fmix(fmix(path ^ depth) ^ pass)
export const uniform = (key: number, dimension: number) =>
  (fmix(key + Math.imul(dimension, 0x9e3779b9)) + 0.5) / 4294967296

export type Ray = {
  origin: Vec3
  direction: Vec3
  min: number
  max: number
  width: number
  spread: number
  /** World-space displacement per pixel, at the sampled focus plane. */
  dx?: Vec3
  dy?: Vec3
  planeDistance?: number
}

/** Intersect the neighboring pixel rays with the tangent plane, retaining
 * non-normalized direction offsets. Secondary rays carry a cone instead. */
export function footprint(ray: Ray, n: Vec3, t: number) {
  const incidence = dot(n, ray.direction)
  const divisor = Math.max(1e-4, Math.abs(incidence))
  if (!ray.dx || !ray.dy) return (ray.width + t * ray.spread) / divisor
  const step = (offset: Vec3) => {
    const a = dot(offset, n)
    const den = incidence + (ray.planeDistance ? a / ray.planeDistance : 0)
    const direction = add(scale(offset, incidence), scale(ray.direction, -a))
    const distance = ray.planeDistance ? t / ray.planeDistance : 1
    return (distance * Math.sqrt(dot(direction, direction))) / Math.max(1e-4, Math.abs(den))
  }
  return Math.max(step(ray.dx), step(ray.dy))
}

/** Pixel origin is top left. The near/far clip distances are measured along
 * the optical axis, whereas ray distances are always in world metres. */
export function makeCamera(o: TraceOptions) {
  const { camera: c, width: w, height: h, lens } = o
  const perspective = c.projection !== 'orthographic'
  if (
    lens &&
    (!perspective || !(lens.focusM > 0) || !(lens.sensorHeightM > 0) || !((c.aperture ?? 0) > 0))
  )
    fail(
      'camera.lens',
      ['camera', 'lens'],
      'A perspective lens needs positive focus, aperture and sensor size.',
    )
  const forward = rotate(c.rotation, [0, 0, -1])
  const right = rotate(c.rotation, [1, 0, 0]),
    up = rotate(c.rotation, [0, 1, 0])
  const span = perspective ? 2 * Math.tan(c.fov * 0.5) : c.height
  const step = span / h
  const dx = scale(right, step),
    dy = scale(up, -step)
  const radius = lens ? lens.sensorHeightM / (span * 2 * c.aperture!) : 0
  const focus = lens?.focusM ?? 1
  const dxFocus = scale(dx, focus),
    dyFocus = scale(dy, focus)
  return (x: number, y: number, key?: number): Ray => {
    const jx = key === undefined ? 0.5 : uniform(key, 0)
    const jy = key === undefined ? 0.5 : uniform(key, 1)
    const offset = add(scale(dx, x + jx - w / 2), scale(dy, y + jy - h / 2))
    if (!perspective)
      return {
        origin: add(c.position, offset),
        direction: forward,
        min: c.near,
        max: c.far,
        width: step,
        spread: 0,
        dx,
        dy,
      }
    let origin = c.position
    let aim = add(forward, offset)
    if (lens && key !== undefined) {
      const theta = 2 * Math.PI * uniform(key, 2)
      const r = radius * Math.sqrt(uniform(key, 3))
      const pupil = add(scale(right, r * Math.cos(theta)), scale(up, r * Math.sin(theta)))
      origin = add(origin, pupil)
      aim = subtract(aim, scale(pupil, 1 / focus))
    }
    const direction = normalize(aim)
    const cos = dot(direction, forward)
    return {
      origin,
      direction,
      min: c.near / cos,
      max: Infinity,
      width: 0,
      spread: step,
      dx: dxFocus,
      dy: dyFocus,
      planeDistance: focus / cos,
    }
  }
}
