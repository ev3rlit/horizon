import { clamp, mix, smooth } from './time.js'
import type { World } from './world.js'

type Site = NonNullable<World['terrain']['elevation']>
type Trail = NonNullable<NonNullable<Site['alpine']>['trail']>

// Surveyed centreline in metres. One projection controls the shallow cut,
// worn soil, scattered stone and withdrawal of vegetation. The shoulder
// extends beyond the walking width to tie the tread into the hillside.
export function trailAt(trail: Trail, x: number, z: number) {
  const { points, width } = trail
  const r = width * 0.5
  const margin = 10 * r
  let nearest = margin * margin,
    level = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (
      x < Math.min(a[0], b[0]) - margin ||
      x > Math.max(a[0], b[0]) + margin ||
      z < Math.min(a[2], b[2]) - margin ||
      z > Math.max(a[2], b[2]) + margin
    )
      continue
    const dx = b[0] - a[0],
      dz = b[2] - a[2]
    const u = x - a[0],
      v = z - a[2]
    const t = clamp((u * dx + v * dz) / Math.max(1e-8, dx * dx + dz * dz))
    const sq = (u - dx * t) ** 2 + (v - dz * t) ** 2
    if (sq >= nearest) continue
    nearest = sq
    level = mix(a[1], b[1], t)
  }
  if (nearest >= margin * margin) return
  const d = Math.sqrt(nearest) / r
  return { level, shoulder: 1 - smooth(0.53, 10, d) ** 0.85, wear: 1 - smooth(0.45, 1.48, d) }
}

export function trailWear(trail: Trail, positions: Float32Array) {
  const wear = new Float32Array(positions.length / 3)
  for (let i = 0; i < wear.length; i++)
    wear[i] = trailAt(trail, positions[i * 3], positions[i * 3 + 2])?.wear ?? 0
  return wear
}
