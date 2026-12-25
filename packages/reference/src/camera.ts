import { add, cross, scale, sub, unit, type Ray } from './math'
import type { Camera } from './scene'

export function pinhole({ eye, target, fovY }: Camera, width: number, height: number) {
  const forward = unit(sub(target, eye))
  const right = unit(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const pitch = (2 * Math.tan((fovY * Math.PI) / 360)) / height
  // Top-left raster origin, square pixels and a one-pixel box filter.
  return (x: number, y: number, u = 0.5, v = 0.5): Ray => ({
    origin: eye,
    direction: unit(
      add(
        forward,
        add(scale(right, (x + u - width / 2) * pitch), scale(up, (height / 2 - y - v) * pitch)),
      ),
    ),
  })
}
