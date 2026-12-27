import type { Raster } from '../field'
import { sampleRaster } from '../field'
import type { TerrainFilter } from './resources'

type Vec3 = readonly [number, number, number]
export type GroundHit = Readonly<{ distance: number; position: Vec3; normal: Vec3 }>
/** Questions about the ground that a raster of heights describes. It is a curve through the samples,
 * the same that is drawn near the camera. */
export type Ground = Readonly<{
  /** Height at world x and z, m. */
  height(x: number, z: number): number
  normal(x: number, z: number): Vec3
  /** The first point of the ground along a unit direction, or null. Eight places per sample are
   * looked at, so a ray that only grazes a bump between them, by a few millimetres, goes on. */
  raycast(from: Vec3, direction: Vec3, maximum?: number): GroundHit | null
}>

/** Prepares queries. `detail` adds what is finer than the samples: heights at world x and z, at most
 * `relief` metres up or down. */
export function groundOf(
  raster: Raster,
  options: Readonly<{
    filter?: TerrainFilter
    detail?: (x: number, z: number) => number
    relief?: number
  }> = {},
): Ground {
  const { filter = 'cubic', detail, relief = detail ? 1 : 0 } = options
  const { columns, rows, spacing, origin, data, channels } = raster
  const height = (x: number, z: number) =>
    sampleRaster(raster, x, z, { filter }) + (detail ? detail(x, z) : 0)
  const normal = (x: number, z: number): Vec3 => {
    const step = spacing * (detail ? 0.01 : 0.05)
    const dx = (height(x + step, z) - height(x - step, z)) / (2 * step)
    const dz = (height(x, z + step) - height(x, z - step)) / (2 * step)
    const size = Math.hypot(dx, 1, dz)
    return [-dx / size, 1 / size, -dz / size]
  }
  // Greatest heights of squares of 2^level cells, with the spline and the detail on top.
  const tops: { across: number; down: number; most: Float32Array }[] = []
  const load = (i: number, j: number) =>
    data[
      (Math.min(Math.max(j, 0), rows - 1) * columns + Math.min(Math.max(i, 0), columns - 1)) * channels
    ]
  const first = new Float32Array((columns - 1) * (rows - 1))
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < columns - 1; i++) {
      let [least, most] = [Infinity, -Infinity]
      for (let k = 0; k < 16; k++) {
        const h = load(i - 1 + (k & 3), j - 1 + (k >> 2))
        least = Math.min(least, h)
        most = Math.max(most, h)
      }
      first[j * (columns - 1) + i] = most + 0.29 * (most - least) + relief
    }
  tops.push({ across: columns - 1, down: rows - 1, most: first })
  while (Math.max(tops.at(-1)!.across, tops.at(-1)!.down) > 1) {
    const { across, down, most } = tops.at(-1)!
    const [w, h] = [Math.ceil(across / 2), Math.ceil(down / 2)]
    const next = new Float32Array(w * h).fill(-Infinity)
    most.forEach((value, k) => {
      const at = (Math.floor(k / across) >> 1) * w + ((k % across) >> 1)
      if (value > next[at]) next[at] = value
    })
    tops.push({ across: w, down: h, most: next })
  }
  const raycast = (from: Vec3, direction: Vec3, maximum = 1e5): GroundHit | null => {
    const p = [(from[0] - origin[0]) / spacing, (from[2] - origin[1]) / spacing]
    const d = [direction[0] / spacing, direction[2] / spacing]
    let [start, end] = [0, maximum]
    const limits = [columns - 1, rows - 1]
    for (let axis = 0; axis < 2; axis++) {
      if (d[axis] === 0) {
        if (p[axis] < 0 || p[axis] > limits[axis]) return null
        continue
      }
      const [a, b] = [-p[axis] / d[axis], (limits[axis] - p[axis]) / d[axis]]
      start = Math.max(start, Math.min(a, b))
      end = Math.min(end, Math.max(a, b))
    }
    const above = (t: number) =>
      from[1] + direction[1] * t - height(from[0] + direction[0] * t, from[2] + direction[2] * t)
    let t = start
    let level = tops.length - 1
    while (t < end) {
      // A little ahead, so that a border belongs to the square that the ray enters.
      const ahead = t + 1e-6 * spacing
      const { across, down, most } = tops[level]
      const cell = [0, 1].map((axis) =>
        Math.min(
          Math.max(Math.floor((p[axis] + d[axis] * ahead) / 2 ** level), 0),
          (axis ? down : across) - 1,
        ),
      )
      let leave = end
      for (let axis = 0; axis < 2; axis++)
        if (d[axis] !== 0)
          leave = Math.min(
            leave,
            Math.max(((cell[axis] + (d[axis] > 0 ? 1 : 0)) * 2 ** level - p[axis]) / d[axis], ahead),
          )
      const lowest = from[1] + direction[1] * (direction[1] < 0 ? leave : t)
      if (lowest > most[cell[1] * across + cell[0]]) {
        t = leave
        level = Math.min(level + 1, tops.length - 1)
        continue
      }
      if (level > 0) {
        level--
        continue
      }
      const steps = detail ? 32 : 8
      let before = t
      for (let i = 1; i <= steps; i++) {
        const now = t + ((leave - t) * i) / steps
        if (above(now) <= 0) {
          let [a, b] = [before, now]
          for (let k = 0; k < 40; k++) {
            const middle = (a + b) / 2
            if (above(middle) > 0) a = middle
            else b = middle
          }
          const position = from.map((value, axis) => value + direction[axis] * b) as unknown as Vec3
          return { distance: b, position, normal: normal(position[0], position[2]) }
        }
        before = now
      }
      t = leave
    }
    return null
  }
  return { height, normal, raycast }
}
