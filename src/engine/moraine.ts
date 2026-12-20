import { smooth } from './time.js'
import type { World } from './world.js'

type Alpine = NonNullable<NonNullable<World['terrain']['elevation']>['alpine']>
type Noise = (x: number, z: number, seed: number) => number

// Deposits along a former ice margin. Heights are absolute crest elevations.
// Build down from the crest at a talus angle. Blending straight from a crest
// to a deep valley bed would give every exposed toe a steep, circular rim.
export function moraineHeight(
  ridges: NonNullable<Alpine['moraines']>,
  x: number,
  z: number,
  spacing: number,
  bed: number,
  f: Noise,
) {
  for (const { from, to, width } of ridges) {
    const dx = to[0] - from[0],
      dz = to[2] - from[2]
    const u = x - from[0],
      v = z - from[2]
    const length = Math.hypot(dx, dz)
    if (length < 1) continue
    const along = (dx * u + dz * v) / length
    const side = (dx * v - dz * u) / (length * width)
    const cap = Math.max(0, -along, along - length) / width
    if (cap >= 1.4 || Math.abs(side) >= 2) continue
    const bend = f(x / width, z / width, 811)
    const ledge = f((x * 3.7) / width, (z * 3.7) / width, 812)
    const debris = f(x / 12, z / 12, 813) * (1 - smooth(3, 14, spacing))
    const cross = side + bend * 0.54 + ledge * 0.15 + debris * 0.034
    const r = Math.hypot(cross, cap)
    if (r >= 1.4) continue
    const t = Math.min(1, Math.max(0, along / length))
    const crest = from[1] + (to[1] - from[1]) * t
    const fall = (Math.hypot(r, 0.133) - 0.133) * (0.56 + cross * 0.117)
    const fill = crest + width * (0.19 * bend + 0.056 * ledge + 0.009 * debris - fall) - bed
    bed += Math.max(0, fill) * smooth(0, width * 0.06, fill) * (1 - smooth(0.94, 1.4, r))
  }
  return bed
}
