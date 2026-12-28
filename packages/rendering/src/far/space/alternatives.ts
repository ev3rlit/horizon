import type { Vec3 } from '../../scene/types'
import { add, cross, dot, normalize, rotate, scaleVector, subtract } from '../../scene/math'
import type { SpaceEye } from './hierarchy'
import type { Ray } from './brick'
import { fail } from '../../ir/fault'

/** Comparison-only point footprints. A finite screen support never certifies full occlusion. */
export function projectPoints(
  points: readonly { id: string; center: Vec3; radius: number }[],
  { camera, size: [w, h] }: SpaceEye,
) {
  const [x, y, z, q] = camera.rotation
  return points.flatMap((p) => {
    const [u, v, b] = rotate([-x, -y, -z, q], subtract(p.center, camera.position))
    if (!(p.radius > 0 && Number.isFinite(p.radius)) || -b <= camera.near) return []
    if (camera.projection === 'orthographic' && -b > camera.far) return []
    const scale =
      camera.projection === 'orthographic' ? h / camera.height : h / (-2 * b * Math.tan(camera.fov / 2))
    const px = w / 2 + u * scale,
      py = h / 2 - v * scale,
      r = p.radius * scale
    if (px + r < 0 || py + r < 0 || px - r > w || py - r > h) return []
    return [{ id: p.id, px, py, radiusPx: r, depth: -b }]
  })
}

export function splatDisc(
  ray: Ray,
  center: Vec3,
  normal: Vec3,
  tangent: Vec3,
  radii: readonly [number, number],
) {
  const n = normalize(normal, [0, 0, 0]),
    v = normalize(cross(n, tangent), [0, 0, 0]),
    u = cross(v, n)
  const direction = normalize(ray.direction, [0, 0, 0])
  const cos = -dot(direction, n)
  if (!(radii[0] > 0 && radii[1] > 0 && cos > 0 && dot(v, v) > 0)) return null
  const distance = dot(subtract(ray.origin, center), n) / cos
  if (distance < 0) return null
  const point = add(ray.origin, scaleVector(direction, distance)),
    delta = subtract(point, center)
  if ((dot(delta, u) / radii[0]) ** 2 + (dot(delta, v) / radii[1]) ** 2 > 1) return null
  return { point, distance, projectedArea: cos * Math.PI * radii[0] * radii[1] }
}

export type Gaussian = Readonly<{
  mean: readonly [number, number]
  covariance: readonly [number, number, number]
  depth: number
  opacity: number
  color: Vec3
}>
export function integrateGaussians(x: number, y: number, points: readonly Gaussian[]) {
  let transmission = 1
  const rgb = [0, 0, 0]
  for (const {
    mean,
    covariance: [xx, xy, yy],
    opacity,
    color,
  } of [...points].sort((a, b) => a.depth - b.depth)) {
    const u = x - mean[0],
      v = y - mean[1],
      det = xx * yy - xy * xy
    if (!(xx > 0 && det > 0 && opacity >= 0 && opacity <= 1))
      fail('farSplat', [], 'Invalid covariance or opacity.')
    const density = opacity * Math.exp((-0.5 * (u * u * yy - 2 * u * v * xy + v * v * xx)) / det)
    for (let k = 0; k < 3; k++) rgb[k] += transmission * density * color[k]
    transmission *= 1 - density
  }
  return { rgb, transmission }
}
