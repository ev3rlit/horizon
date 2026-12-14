import type { ElevationGrid } from './elevation.js'
import type { World } from './world.js'
import { limits } from './limits.js'

// Two sweeps compute the lower envelope of linear ramps in the Manhattan
// metric. Differences on a grid edge cannot exceed the cost of that edge.
function relax(values: Uint16Array | Float32Array, n: number, cost: number) {
  for (let i = 0; i < values.length; i++) {
    if (i >= n) values[i] = Math.min(values[i], values[i - n] + cost)
    if (i % n !== 0) values[i] = Math.min(values[i], values[i - 1] + cost)
  }
  for (let i = values.length - 1; i >= 0; i--) {
    if (i < values.length - n) values[i] = Math.min(values[i], values[i + n] + cost)
    if (i % n !== n - 1) values[i] = Math.min(values[i], values[i + 1] + cost)
  }
}

function read(values: Uint16Array | Float32Array, n: number, u: number, v: number) {
  const i = Math.min(n - 2, Math.floor(u)),
    j = Math.min(n - 2, Math.floor(v))
  const a = j * n + i,
    p = u - i,
    q = v - j
  const t = values[a] * (1 - p) + values[a + 1] * p
  const b = values[a + n] * (1 - p) + values[a + n + 1] * p
  return t * (1 - q) + b * q
}

// Manhattan distance to slopes exceeding sqrt(0.23) / 2 (~24% grade).
export function slopeDistance(grid: ElevationGrid) {
  const { heights: h, side: n } = grid
  const spacing = 32000 / (n - 1)
  const dist = new Uint16Array(n * n).fill(32000)
  for (let z = 1; z < n - 1; z++)
    for (let x = 1; x < n - 1; x++) {
      const i = z * n + x
      const dx = h[i + 1] - h[i - 1],
        dz = h[i + n] - h[i - n]
      if (dx * dx + dz * dz > spacing * spacing * 0.23) dist[i] = 0
    }
  relax(dist, n, 1)
  return (x: number, z: number) => read(dist, n, (x + 16000) / spacing, (z + 16000) / spacing) * spacing
}

// Fit the distant skyline at a fixed survey point. A ray only needs the
// largest rise/run. Subtracting a uniform datum or a planar grade cannot
// change the winning sample along a ray. Work in the source DEM so the
// result is independent of lenses, weather and capture resolution.
export function skylineDistance({ heights, side: n }: ElevationGrid, cx: number, cz: number) {
  const step = 32000 / (n - 1)
  const cost = new Uint16Array(n * n).fill(32000)
  const eye = read(heights, n, (cx + 16000) / step, (cz + 16000) / step) + 1.8
  const rays = 1280
  for (let i = 0; i < rays; i++) {
    const angle = (2 * Math.PI * i) / rays
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    let best = -Infinity,
      peak = -1
    // Near detail is already protected by the main pitch and trail.
    for (let r = 2330; r < 45500; r += step) {
      const x = cx + r * dx,
        z = cz + r * dz
      if (Math.abs(x) > 16000 || Math.abs(z) > 16000) break
      const a = (x + 16000) / step,
        b = (z + 16000) / step
      const slope = (read(heights, n, a, b) - eye) / r
      if (slope > best) {
        best = slope
        peak = Math.round(b) * n + Math.round(a)
      }
    }
    if (peak >= 0) cost[peak] = 0
  }
  relax(cost, n, 1)
  return (x: number, z: number) => step * read(cost, n, (x + 16000) / step, (z + 16000) / step)
}

export type Sample = (x: number, z: number, spacing: number) => number
const limit = 0.74

// A fixed line segment in the world, independent of the current camera.
// Use its distance at a virtual height R so the centre has finite density.
// Distance to a set is 1-Lipschitz. At very small budgets the height term
// must keep growing even when the horizontal gradient has reached its cap.
type DetailLine = NonNullable<World['terrain']['elevation']>['detailLine']

// Capture a chord once. Editing camera keys later must not silently move
// the terrain under an unrelated bookmark or invalidate the geometry cache.
export function lineFromTrack(camera: World['camera']): DetailLine {
  const point = ({ eye }: World['camera'][number]): [number, number] => [
    Math.round(eye[0]),
    Math.round(eye[2]),
  ]
  const from = point(camera[0]),
    to = point(camera.at(-1)!)
  if ([...from, ...to].some((v) => v < limits.focus.min || v > limits.focus.max)) return
  if (from[0] === to[0] && from[1] === to[1]) return
  return { from, to, radius: 256 }
}

export function lineDetail(line: DetailLine) {
  if (!line) return
  const { from, to, radius } = line
  // Canonical order keeps a reversed segment bit-identical.
  const swap = from[0] > to[0] || (from[0] === to[0] && from[1] > to[1])
  const [ax, az] = swap ? to : from
  const [bx, bz] = swap ? from : to
  const u = bx - ax,
    v = bz - az
  const lengthSquared = u * u + v * v
  if (lengthSquared < 1) throw new RangeError('정밀 구간이 1 m보다 짧습니다.')
  const inv = 1 / lengthSquared
  return (x: number, z: number, scale: number) => {
    const t = Math.max(0, Math.min(1, ((x - ax) * u + (z - az) * v) * inv))
    const dx = x - ax - t * u,
      dz = z - az - t * v
    const ratio = 0.035 * scale
    const slope = Math.min(limit, ratio),
      height = radius * ratio
    return Math.sqrt(height * height + slope * slope * (dx * dx + dz * dz))
  }
}

const step = 4
const radius = 48
const half = radius / step
const side = half * 2 + 1

// A planar slope can be steep yet interpolate perfectly. Probe the
// midpoint residual, not just the gradient, on both axes around the site.
function crags(x: number, z: number, cells: number, sample: Sample, slope: number) {
  const q = 576 / cells
  const start = 0.95 * q
  const heights = new Float32Array(side * side)
  const pitch = new Float32Array(side * side).fill(100000)
  for (let j = -half; j <= half; j++)
    for (let i = -half; i <= half; i++)
      heights[(j + half) * side + i + half] = sample(x + i * step, z + j * step, 0.5)
  for (let j = 1 - half; j < half; j++)
    for (let i = 1 - half; i < half; i++) {
      const d = Math.hypot(i, j) * step
      if (d > radius) continue
      const k = (j + half) * side + i + half
      const dx = Math.abs(heights[k] - (heights[k - 1] + heights[k + 1]) * 0.5)
      const dz = Math.abs(heights[k] - (heights[k - side] + heights[k + side]) * 0.5)
      // Calibrated on 8 m chords. Mild residuals usually leave the site's
      // original cone unchanged. Cap the refinement at an 8 m residual.
      pitch[k] = (0.48 + 0.007 * d) * q * Math.max(1, 8 / Math.max(0.02, dx, dz))
    }
  // Bilinear interpolation has |grad| <= 0.18 sqrt(2). The second ramp
  // returns the field continuously to the site's slope at the outer rim.
  relax(pitch, side, 0.18 * step)
  const edge = start - (limit - slope) * radius

  // Estimate added triangles from area / pitch² before the global RTIN
  // budget fit. A leaf of longest edge L has area L² / 4 and L is between
  // roughly pitch / sqrt(2) and pitch. Use 6 as a density estimate only.
  const estimate = (bias: number) => {
    let extra = 0
    for (let j = -half; j <= half; j++)
      for (let i = -half; i <= half; i++) {
        const d = Math.sqrt(i * i + j * j) * step
        if (d >= radius) continue
        const base = start + slope * d
        const target = Math.max(pitch[(j + half) * side + i + half] + bias, edge + limit * d)
        if (target < base) extra += 1 / (target * target) - 1 / (base * base)
      }
    return extra * 6 * step * step
  }
  const allowance = 2 * cells * cells * 0.01
  let bias = 0
  if (estimate(0) > allowance) {
    // Adding a constant preserves the gradient bound. This also limits
    // the cost of a group of unusually rugged, closely spaced sites.
    let lo = 0,
      hi = start + slope * radius
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2
      if (estimate(mid) > allowance) lo = mid
      else hi = mid
    }
    bias = hi
  }
  return (dx: number, dz: number, distance: number) =>
    Math.max(read(pitch, side, dx / step + half, dz / step + half) + bias, edge + limit * distance)
}

export function siteDetail(
  sites: readonly [number, number][] | undefined,
  cells: number,
  sample: Sample,
) {
  if (!sites?.length) return
  const q = 576 / cells
  const slope = Math.min(limit, 0.12 * q)
  const patches = slope < limit ? sites.map(([x, z]) => crags(x, z, cells, sample, slope)) : undefined
  const points = sites.flat()
  return (x: number, z: number, primary: number) => {
    let closest = Infinity
    let best = primary
    for (let i = 0; i < points.length; i += 2) {
      const dx = x - points[i],
        dz = z - points[i + 1]
      const squared = dx * dx + dz * dz
      if (patches && squared < radius * radius)
        best = Math.min(best, patches[i >> 1](dx, dz, Math.sqrt(squared)))
      closest = Math.min(closest, squared)
    }
    return Math.min(best, 0.95 * q + slope * Math.sqrt(closest))
  }
}

// Distance penalty in metres for the RTIN edge length. A steady slope has
// a small midpoint residual. A divide, saddle or incised gully may have a
// large residual even where the symmetric first derivative vanishes.
// Measure both axes and both diagonals, taking the strongest response.
export function reliefCost({ side: n, heights: h }: ElevationGrid) {
  const step = 32000 / (n - 1)
  const c = new Float32Array(h.length).fill(32000)
  if (n < 3) return () => 32
  for (let z = 1; z < n - 1; z++)
    for (let i = z * n + 1; i < (z + 1) * n - 1; i++) {
      const bend = (k: number) => Math.abs(h[i - k] + h[i + k] - 2 * h[i])
      const curvature = Math.max(bend(1), bend(n), 0.6 * bend(n + 1), 0.6 * bend(n - 1)) / step
      c[i] = Math.max(0, 1 - curvature / 0.45) * 32
    }
  // Bound |grad| by .28 sqrt(2) to leave headroom for range and distance.
  relax(c, n, 0.28 * step)
  return (x: number, z: number) => read(c, n, (x + 16000) / step, (z + 16000) / step)
}
