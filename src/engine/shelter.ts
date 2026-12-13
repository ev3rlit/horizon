import { clamp, mix } from './time.js'
import type { ElevationGrid } from './elevation.js'

// Negative relative height means the centre projects above the nearby
// rim. At each radius only use complete opposite pairs. This makes the
// response to a planar slope zero everywhere, even on the tile border.
export function shelterGrid({ side: n, heights: h }: ElevationGrid, span = 32000) {
  const result = new Float32Array(n * n)
  const step = span / (n - 1)
  function rim(x: number, z: number, r: number) {
    const i = x + n * z
    let sum = 0,
      pairs = 0
    if (x >= r && x + r < n) {
      sum += h[i - r] + h[i + r] - 2 * h[i]
      pairs++
    }
    if (z >= r && z + r < n) {
      sum += h[i - n * r] + h[i + n * r] - 2 * h[i]
      pairs++
    }
    return pairs ? sum / (2 * pairs * r * step) : 0
  }
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      // The three local relief factors approximate shelter at ~30/125/375 m
      // on a 1025² DEM. This is a dimensionless mask, not a snow depth.
      const slope = 0.42 * rim(x, z, 1) + 0.4 * rim(x, z, 4) + 0.18 * rim(x, z, 12)
      result[x + n * z] = clamp(slope * 9, -1, 1)
    }
  return result
}

// Interpolate at mesh vertices once in the generation worker. No texture
// or grid allocation in the frame loop, no dependence on the sun or eye.
export function vertexShelter(grid: ElevationGrid, positions: Float32Array, span = 32000) {
  const field = shelterGrid(grid, span)
  const n = grid.side,
    scale = (n - 1) / span
  const values = new Float32Array(positions.length / 3)
  for (let i = 0; i < values.length; i++) {
    const u = (positions[3 * i] + span / 2) * scale,
      v = (positions[3 * i + 2] + span / 2) * scale
    const x = Math.min(n - 2, Math.floor(u)),
      z = Math.min(n - 2, Math.floor(v))
    const k = x + z * n
    values[i] = mix(
      mix(field[k], field[k + 1], u - x),
      mix(field[k + n], field[k + n + 1], u - x),
      v - z,
    )
  }
  return values
}
