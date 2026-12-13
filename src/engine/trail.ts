import { clamp, mix, smooth } from './time.js'
import type { World } from './world.js'

type Point = [number, number]
type Relief = NonNullable<World['terrain']['elevation']>
export type Trail = NonNullable<Relief['trail']>

// Tangents have the direction of the two surrounding points. Limit their
// length to the shorter adjacent chord, even at a sharp turn after a long
// straight. Sample the same small polyline for relief, instances and paint.
export function trailLine({ points }: Trail) {
  const tangent = points.map(([x, z], i): Point => {
    if (!i || i === points.length - 1) return [0, 0]
    const [a, b] = points[i - 1],
      [u, v] = points[i + 1]
    const gain = Math.min(
      0.5,
      Math.min(Math.hypot(x - a, z - b), Math.hypot(x - u, z - v)) /
        Math.max(1e-8, Math.hypot(u - a, v - b)),
    )
    return [(u - a) * gain, (v - b) * gain]
  })
  const line: Point[] = [[...points[0]]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    const n = Math.min(32, Math.max(6, Math.ceil(Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1])) * 2)))
    for (let j = 1; j <= n; j++) {
      const t = j / n
      const at = (k: number) =>
        mix(a[k], b[k], t * t * (3 - 2 * t)) +
        t * (1 - t) * ((1 - t) * tangent[i - 1][k] - t * tangent[i][k])
      line.push([at(0), at(1)])
    }
  }
  return line
}

type Section = {
  start: number
  length: number
  x: number
  z: number
  dx: number
  dz: number
  inv: number
  left: number
  right: number
  top: number
  bottom: number
}

function squared(s: Section, x: number, z: number) {
  const u = x - s.x,
    v = z - s.z
  const t = clamp((u * s.dx + v * s.dz) * s.inv)
  return (u - t * s.dx) ** 2 + (v - t * s.dz) ** 2
}

type Bed = (x: number, z: number) => number

// A lower and an upper envelope of cones with slope g. On an equally
// spaced line the extrema of all n cones cost two linear scans. Their
// midpoint avoids a preference for either digging or filling. The small
// smoothing kernel is a convex combination of shifted profiles, so it
// preserves the grade bound even across corners.
function gradeProfile(pieces: Section[], length: number, grade: number, bed: Bed) {
  const count = Math.max(1, Math.min(Math.ceil(length / 0.65), 8192))
  const step = length / count
  const delta = (step * grade) / 100
  const low = new Float64Array(count + 1)
  const high = new Float64Array(count + 1)
  let j = 0
  for (let i = 0; i <= count; i++) {
    const d = i * step
    while (j + 1 < pieces.length && pieces[j + 1].start < d) j++
    const s = pieces[j]
    const t = clamp((d - s.start) / Math.max(1e-12, s.length))
    const h = bed(s.x + s.dx * t, s.z + s.dz * t)
    low[i] = i ? Math.min(h, low[i - 1] + delta) : h
    high[i] = i ? Math.max(h, high[i - 1] - delta) : h
  }
  for (let i = count - 1; i >= 0; i--) {
    low[i] = Math.min(low[i], low[i + 1] + delta)
    high[i] = Math.max(high[i], high[i + 1] - delta)
  }
  const at = (i: number) => {
    const k = clamp(i, 0, count)
    return (low[k] + high[k]) * 0.5
  }
  const h = new Float64Array(count + 1)
  for (let i = 0; i <= count; i++)
    h[i] = (at(i - 2) + 4 * at(i - 1) + 6 * at(i) + 4 * at(i + 1) + at(i + 2)) / 16
  return (station: number) => {
    const a = clamp(station / Math.max(1e-12, step), 0, count)
    const i = Math.min(count - 1, Math.floor(a))
    return mix(h[i], h[i + 1], a - i)
  }
}

export function trailField(trail: Trail, bed?: Bed) {
  const line = trailLine(trail),
    { width } = trail
  const xs = line.map((p) => p[0]),
    zs = line.map((p) => p[1])
  const west = Math.min(...xs),
    east = Math.max(...xs)
  const north = Math.min(...zs),
    south = Math.max(...zs)
  let along = 0
  const pieces: Section[] = line.slice(1).map(([u, v], i) => {
    const [x, z] = line[i],
      dx = u - x,
      dz = v - z
    const start = along
    const length = Math.hypot(dx, dz)
    along += length
    return {
      start,
      length,
      x,
      z,
      dx,
      dz,
      inv: 1 / Math.max(dx * dx + dz * dz, 1e-15),
      left: Math.min(u, x),
      right: Math.max(u, x),
      top: Math.min(z, v),
      bottom: Math.max(z, v),
    }
  })
  const profile = bed && trail.gradeLimit && gradeProfile(pieces, along, trail.gradeLimit, bed)
  // Consecutive fragments share a small bounding rectangle. Skip them
  // together when filling a tile or counting triangles far from the path.
  const group = 12
  const bins = Array.from({ length: Math.ceil(pieces.length / group) }, (_, i) => {
    const section = pieces.slice(i * group, (i + 1) * group)
    return {
      section,
      left: Math.min(...section.map((s) => s.left)),
      right: Math.max(...section.map((s) => s.right)),
      top: Math.min(...section.map((s) => s.top)),
      bottom: Math.max(...section.map((s) => s.bottom)),
    }
  })
  // Farther than the caller's search radius, the exact distance is
  // immaterial to the relief, distribution and cover rules.
  function nearest(x: number, z: number, limit: number, hit?: { station: number }) {
    if (x < west - limit || x > east + limit || z < north - limit || z > south + limit) return limit
    let best = limit * limit
    for (let i = 0; i < bins.length; i++) {
      const bin = bins[i]
      if (x < bin.left - limit || x > bin.right + limit || z < bin.top - limit || z > bin.bottom + limit)
        continue
      const parts = bin.section
      for (let j = 0; j < parts.length; j++) {
        const s = parts[j]
        if (x < s.left - limit || x > s.right + limit || z < s.top - limit || z > s.bottom + limit)
          continue
        const next = squared(s, x, z)
        if (next < best) {
          best = next
          if (hit)
            hit.station = s.start + s.length * clamp(((x - s.x) * s.dx + (z - s.z) * s.dz) * s.inv)
        }
      }
    }
    return Math.sqrt(best)
  }
  function distance(x: number, z: number, limit: number) {
    return nearest(x, z, limit)
  }
  // Cap applied offsets. A narrow footpath cannot turn a cliff into a
  // gentle slope. Feather the shoulder and fade at coarse mesh pitches.
  function shape(x: number, z: number, spacing: number, base: number) {
    if (!profile || spacing >= 2.2 * width) return base
    const hit = { station: 0 }
    const radius = 1.76 * width
    const d = nearest(x, z, radius, hit)
    if (d >= radius) return base
    const amount = (1 - smooth(0.24 * width, radius, d)) * (1 - smooth(0.6, 2.2, spacing / width))
    const cap = 0.95 * width
    return base + amount * clamp(profile(hit.station) - base, -cap, cap)
  }
  function wear(x: number, z: number, spacing: number) {
    if (spacing >= 2.2 * width) return 0
    const u = distance(x, z, width) / width
    return (1 - smooth(0.14, 0.81, u)) * (1 - smooth(0.6, 2.2, spacing / width))
  }
  // The artist's whole line fits in a fixed R8 distance field. Rasterise
  // narrow bounding rectangles into this image once on a path edit. No
  // per-pixel segment loop in the renderer, even on the longest valid trail.
  function raster() {
    const center: Point = [(west + east) * 0.5, (north + south) * 0.5]
    const span = Math.max(40 * width, Math.max(east - west, south - north) + 5 * width)
    const size = span <= 136 * width ? 512 : 1024
    const data = new Uint8Array(size * size),
      metres = span / size,
      radius = 1.5 * width
    const x0 = center[0] - span * 0.5 + metres * 0.5,
      z0 = center[1] - span * 0.5 + metres * 0.5
    for (const s of pieces) {
      const first = Math.max(0, Math.ceil((s.left - radius - x0) / metres))
      const last = Math.min(size - 1, Math.floor((s.right + radius - x0) / metres))
      const top = Math.max(0, Math.ceil((s.top - radius - z0) / metres))
      const bottom = Math.min(size - 1, Math.floor((s.bottom + radius - z0) / metres))
      for (let j = top; j <= bottom; j++) {
        const z = z0 + j * metres
        for (let i = first; i <= last; i++) {
          const d = squared(s, x0 + i * metres, z)
          if (d < radius * radius) {
            const k = j * size + i
            data[k] = Math.max(data[k], Math.round(255 * (1 - Math.sqrt(d) / radius)))
          }
        }
      }
    }
    return { data, size, center, span }
  }
  return { width, depth: trail.depth, wear, distance, shape, raster }
}
