// A shutter-time preview for R4 only. Deterministic particles in metres
// streak through the same camera and disappear behind the first opaque hit.
// They contribute no geometry, shadows or radiance to the reference passes.
import { add, cross, dot, scale, sub, unit, type Vec } from '../../../../../packages/reference/src/math'
import type { Primary } from '../../../polar-relay/reference/primary'
import { uniform } from '../../../../../packages/reference/src/sampler'
import type { Camera } from '../../../../../packages/reference/src/scene'
import { clamp } from './surfaces'

export function flurries(
  rgb: Float32Array,
  p: Pick<Primary, 'width' | 'height' | 'u' | 'v' | 'depth'>,
  camera: Camera,
) {
  const { width, height, depth } = p
  const f = height / (2 * Math.tan((camera.fovY * Math.PI) / 360))
  const ahead = unit(sub(camera.target, camera.eye))
  const right = unit(cross(ahead, [0, 1, 0])),
    up = cross(right, ahead)
  function project(v: Vec) {
    const a = sub(v, camera.eye)
    const z = dot(a, ahead)
    return [width * 0.5 + (f * dot(a, right)) / z, height * 0.5 - (f * dot(a, up)) / z, z]
  }
  for (let i = 1; i <= 2600; i++) {
    const rand = (d: number) => uniform(i, d)
    const centre: Vec =
      i <= 2400
        ? [(rand(1) - 0.5) * 42, rand(2) * 28 - 9, -5 - rand(3) * 22]
        : [(rand(1) - 0.5) * 12, rand(2) * 9 - 2, -1.1 - rand(3) * 5]
    const velocity: Vec = [-1.6 - rand(4) * 2.6, -2.7 - rand(5) * 1.55, -0.9 + rand(6) * 2.1]
    const [x0, y0, z] = project(centre)
    if (z < 0.9 || x0 < -70 || x0 > width + 70 || y0 < -70 || y0 > height + 70) continue
    const [x1, y1] = project(add(centre, scale(velocity, 1 / 47)))
    const dx = x1 - x0,
      dy = y1 - y0
    const blur = 0.4 + (f * (0.00085 + 0.0023 * rand(7))) / z
    const radius = blur * 3.2
    const d2 = dx * dx + dy * dy
    const alpha = Math.min(1, (0.012 + 1.59 * rand(8) ** 10) * Math.exp(-z * 0.14))
    const distance = Math.hypot(...sub(centre, camera.eye))
    const top = Math.max(0, Math.floor(Math.min(y0, y1) - radius)),
      bottom = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + radius))
    const left = Math.max(0, Math.floor(Math.min(x0, x1) - radius)),
      end = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + radius))
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= end; x++) {
        const k = y * width + x
        if (depth[k] && depth[k] < distance) continue
        const u = x + p.u - x0,
          v = y + p.v - y0
        const along = clamp((dx * u + dy * v) / d2)
        const r2 = ((u - along * dx) ** 2 + (v - along * dy) ** 2) / (blur * blur)
        const coverage = alpha * (0.3 + 0.7 * Math.sin(Math.PI * along)) * Math.exp(-r2 * 0.69)
        for (let c = 0; c < 3; c++) rgb[3 * k + c] += (276 - rgb[3 * k + c]) * coverage
      }
  }
}
