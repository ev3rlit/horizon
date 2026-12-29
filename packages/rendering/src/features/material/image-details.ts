import { materialPixelCount, checkedChannel, materialTap, saturateMask } from './image-channel'
import { whole, within } from './node'
import type { RasterEdge } from './runtime-raster'

/** Derive relief details from a normalized scalar height chart. Inputs are in metres, normals
 * are unit tangent vectors (positive y points toward the top row). Curvature is signed in 1/m.
 * Occlusion is an eight-direction horizon estimate at the specified radius in texels. */
export function materialHeightDetails(
  width: number,
  height: number,
  values: ArrayLike<number>,
  options: Readonly<{
    extentM: readonly [number, number]
    depthM: number
    radius?: number
    edge?: RasterEdge
  }>,
) {
  const count = materialPixelCount(width, height)
  const { extentM, edge = 'clamp' } = options
  const radius = whole(options.radius ?? 4, 'radius', 1, 128)
  const depth = within(options.depthM, 'depthM', 0, 1e4)
  const dx = within(extentM[0], 'widthM', 1e-6, 1e6) / width,
    dy = within(extentM[1], 'heightM', 1e-6, 1e6) / height
  const tap = materialTap(width, height, checkedChannel(count, values), edge)
  const normal = new Float32Array(count * 3),
    cavity = new Float32Array(count),
    curvature = new Float32Array(count),
    occlusion = new Float32Array(count)
  const directions = Array.from({ length: 8 }, (_, i) => [
    Math.cos((i * Math.PI) / 4),
    Math.sin((i * Math.PI) / 4),
  ])
  for (let i = 0; i < count; i++) {
    const x = i % width,
      y = Math.floor(i / width),
      center = values[i]
    const left = tap(x - 1, y),
      right = tap(x + 1, y),
      down = tap(x, y + 1),
      up = tap(x, y - 1)
    const sx = ((right - left) * depth) / (2 * dx),
      sy = ((up - down) * depth) / (2 * dy)
    const len = Math.hypot(1, sx, sy)
    normal.set([-sx / len, -sy / len, 1 / len], 3 * i)
    const d2x = ((left + right - 2 * center) * depth) / (dx * dx)
    const d2y = ((up + down - 2 * center) * depth) / (dy * dy)
    const dxy =
      ((tap(x + 1, y - 1) - tap(x - 1, y - 1) - tap(x + 1, y + 1) + tap(x - 1, y + 1)) * depth) /
      (4 * dx * dy)
    const mean = ((1 + sy * sy) * d2x + (1 + sx * sx) * d2y - 2 * sx * sy * dxy) / (2 * len ** 3)
    curvature[i] = mean
    cavity[i] = saturateMask(mean * Math.sqrt(dx * dy))
    let blocked = 0
    for (const [vx, vy] of directions) {
      let horizon = 0
      const run = Math.hypot(vx * dx, vy * dy)
      const tangent = (sx * vx * dx - sy * vy * dy) / run
      for (let step = 1; step <= radius; step++) {
        const rise = (tap(x + vx * step, y + vy * step) - center) * depth
        horizon = Math.max(horizon, Math.atan(rise / (step * run)) - Math.atan(tangent))
      }
      blocked += Math.sin(Math.min(horizon, Math.PI / 2)) ** 2
    }
    occlusion[i] = 1 - blocked / directions.length
  }
  return { normal, curvature, cavity, occlusion }
}
