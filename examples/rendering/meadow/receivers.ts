import type { Pose } from './camera'
import { meadow } from './planting'
import { sun } from './sun'

// A point that shadows a visible receiver lies upstream of it along the
// light ray. It cannot cross a frustum plane that also contains that ray.
// Retain all other planes' exterior half-spaces. In particular a low sun
// behind the viewer can cast long shadows from behind the camera.
export function receiverVolume(p: Pose) {
  const [hx, , hz] = sun.horizontal,
    [vx, vy, vz] = sun.vertical
  const sx = -hz * vy,
    sy = hz * vx - hx * vz,
    sz = hx * vy
  const ca = Math.cos(p.yaw),
    sa = Math.sin(p.yaw),
    cp = Math.cos(p.pitch),
    sp = Math.sin(p.pitch)
  const ty = Math.tan(meadow.fov / 2),
    tx = (ty * 16) / 9
  const along = sx * sa + sz * ca,
    side = sx * ca - sz * sa,
    up = sy * cp - along * sp,
    front = along * cp + sy * sp
  const guard = 1e-5
  const left = front * tx + side > guard,
    right = front * tx - side > guard
  const down = front * ty + up > guard,
    top = front * ty - up > guard
  const fx = Math.hypot(1, tx),
    fy = Math.hypot(1, ty)
  // A bilinear comparison can touch the adjacent depth texel. Allow
  // two full diagonals plus a guard for snapping and coordinate roundoff.
  const pad = (2 * Math.hypot(sun.width, sun.height)) / 1024 + 0.025
  return (x: number, y: number, z: number, radius: number) => {
    const f = x * sa + z * ca,
      d = f * cp + y * sp
    const w = x * ca - z * sa,
      h = y * cp - f * sp
    const r = radius + pad
    const wide = d * tx + r * fx,
      high = d * ty + r * fy
    return !(
      (front > guard && d < -r) ||
      (left && w < -wide) ||
      (right && w > wide) ||
      (down && h < -high) ||
      (top && h > high)
    )
  }
}
export type ReceiverVolume = ReturnType<typeof receiverVolume>
