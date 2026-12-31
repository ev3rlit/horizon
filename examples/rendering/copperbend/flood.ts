import { grid, sampleAt, river } from './terrain'

const { side, center } = grid
export const reach = { min: 0, max: 8, step: 1 / 16 }
export const banks = {
  A: { x: 130.5, s: 282.75 },
  B: { x: 29, s: 485.75 },
} as const
export type Site = { x: number; s: number }
export function vertex({ x, s }: Site) {
  const clamp = (n: number) => Math.max(0, Math.min(side - 1, Math.round(sampleAt(n))))
  return clamp(x) + clamp(s - center) * side
}

// This short spillway crosses a ridge on the left bank in survey 703.
export const sill = {
  height: 5.875,
  vertices: [
    ...[500.25, 507.5, 514.75].map((s) => vertex({ x: 29, s })),
    ...[36.25, 43.5, 50.75, 58].map((x) => vertex({ x, s: 514.75 })),
  ],
}
export const mainChannel = vertex({ x: river(0), s: 0 })

/** Minimum crest along any path to the river. Bucket order is exact for the
 * surveyed 1/16 m heights. The rim stretches, so this is never a distance. */
export function connection(ground: Float32Array, width = side, source = mainChannel) {
  const level = new Float32Array(ground.length).fill(Infinity)
  const byStage = Array.from({ length: reach.max / reach.step + 1 }, (): number[] => [])
  const start = Math.max(0, ground[source])
  if (start > reach.max) return level
  level[source] = start
  byStage[start / reach.step].push(source)
  const offsets = [-1, 1, -width, width, 1 - width, width - 1]
  for (let b = 0; b < byStage.length; b++) {
    // A flat may extend the current bucket as we traverse it.
    for (const k of byStage[b]) {
      const col = k % width
      const threshold = b * reach.step
      if (threshold !== level[k]) continue
      for (const offset of offsets) {
        const q = k + offset
        if (q < 0 || q >= ground.length || Math.abs((q % width) - col) > 1) continue
        const next = Math.max(threshold, ground[q])
        if (next > reach.max || next >= level[q]) continue
        level[q] = next
        byStage[next / reach.step].push(q)
      }
    }
  }
  return level
}

// Within one planar triangle the submerged subset is convex. Any connected
// vertex suffices, but an isolated hollow below the plane must stay exposed.
export function touches(level: Float32Array, stage: number, x: number, s: number) {
  const u = sampleAt(x),
    v = sampleAt(s - center)
  if (u < 0 || v < 0 || u >= side - 1 || v >= side - 1) return false
  const i = Math.floor(u),
    j = Math.floor(v),
    k = i + j * side
  return Math.min(level[k + 1], level[k + side], level[u - i + v - j <= 1 ? k : k + side + 1]) <= stage
}
