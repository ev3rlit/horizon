import { clamp, mix, smooth } from './time.js'
import { channels } from './drainage.js'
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
  return vertexField(grid, positions, span, shelterGrid(grid, span))
}

// Accumulation comes from one complete source watershed, never a camera
// crop or a mesh partition. Incision and material weathering reuse it.
export function vertexRunoff(grid: ElevationGrid, positions: Float32Array) {
  const field = grid.channels ?? channels(grid.side, grid.heights)
  const values = vertexField(grid, positions, 32000, field)
  // External rings use a coarser DEM without upstream data. Relax the
  // influence inside the final 250 m instead of inventing a new watershed.
  for (let i = 0; i < values.length; i++) {
    const radius = Math.max(Math.abs(positions[3 * i]), Math.abs(positions[3 * i + 2]))
    values[i] *= 1 - smooth(15750, 16000, radius)
  }
  return values
}

// Coordinates here are in DEM texels. Clamp the upwind taps outside
// the survey while its influence fades over the final probe radius.
export function bilinear(field: Float32Array, n: number, u: number, v: number) {
  u = clamp(u, 0, n - 1)
  v = clamp(v, 0, n - 1)
  const x = Math.min(n - 2, Math.floor(u)),
    z = Math.min(n - 2, Math.floor(v))
  const k = x + z * n
  return mix(mix(field[k], field[k + 1], u - x), mix(field[k + n], field[k + n + 1], u - x), v - z)
}
function vertexField(grid: ElevationGrid, positions: Float32Array, span: number, field: Float32Array) {
  const n = grid.side,
    scale = (n - 1) / span
  const values = new Float32Array(positions.length / 3)
  for (let i = 0; i < values.length; i++) {
    const u = (positions[3 * i] + span / 2) * scale,
      v = (positions[3 * i + 2] + span / 2) * scale
    values[i] = bilinear(field, n, u, v)
  }
  return values
}
