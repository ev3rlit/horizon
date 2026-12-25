// The GPU and tracer share centimetre-spaced R8 height and pressure samples.
// Walk the intersected cells in order instead of sending millions of tiny
// triangles through the object BVH. Both endpoints of the ray stay open.
import { unit, type Ray, type Vec } from '../../../packages/reference/src/math'
import type { Triangle } from '../../../packages/reference/src/scene'
import { deck } from './snow'

type Grid = { [K in keyof typeof deck]: number }
export const pressedSnow = 127
export type Contact = { t: number; face: Triangle; pressure: number }

export function relief(samples: Uint8Array, first: number, grid: Grid = deck) {
  const { columns, rows, x, d, width, length } = grid
  if (samples.length !== columns * rows * 2 || columns < 1 || rows < 1 || width <= 0 || length <= 0)
    throw Error('Invalid snow surface')
  const dx = width / columns,
    dz = length / rows
  const clamp = (i: number, n: number) => (i < 0 ? 0 : i >= n ? n - 1 : i)
  const texel = (i: number, j: number) => 2 * (clamp(i, columns) + columns * clamp(j, rows))
  // Bounds overlap by one sample, so a peak on the boundary belongs to
  // both neighbours. A grazing ray usually skips most of these blocks.
  const span = 16,
    stride = Math.ceil((columns + 1) / span)
  const lo = new Uint8Array(stride * Math.ceil((rows + 1) / span)).fill(255)
  const hi = new Uint8Array(lo.length)
  for (let j = -1; j < rows; j += span)
    for (let i = -1; i < columns; i += span) {
      const k = ((i + 1) >> 4) + stride * ((j + 1) >> 4)
      for (let v = j; v <= Math.min(rows, j + span); v++)
        for (let u = i; u <= Math.min(columns, i + span); u++) {
          const h = samples[texel(u, v)]
          lo[k] = Math.min(lo[k], h)
          hi[k] = Math.max(hi[k], h)
        }
    }
  function intersect(ray: Ray, max = Infinity, min = 0): Contact | null {
    const { origin: o, direction: r } = ray
    let t = min,
      end = max
    // Clip all three slabs before converting the ray to texel coordinates.
    for (let axis = 0; axis < 3; axis++) {
      const a = axis === 0 ? x : axis === 1 ? 0 : -d - length
      const b = axis === 0 ? x + width : axis === 1 ? 0.255 : -d
      if (r[axis] === 0) {
        if (o[axis] < a || o[axis] > b) return null
      } else {
        const l = (a - o[axis]) / r[axis],
          h = (b - o[axis]) / r[axis]
        t = Math.max(t, Math.min(l, h))
        end = Math.min(end, Math.max(l, h))
      }
      if (t > end) return null
    }
    // The half cells along the four edges use clamp-to-edge samples.
    const u0 = (o[0] - x) / dx - 0.5,
      v0 = (-o[2] - d) / dz - 0.5
    const du = r[0] / dx,
      dv = -r[2] / dz
    const sx = du < 0 ? -1 : 1,
      sz = dv < 0 ? -1 : 1
    let i = Math.floor(u0 + t * du),
      j = Math.floor(v0 + t * dv)
    while (t <= end && i >= -1 && j >= -1 && i < columns && j < rows) {
      const bx = (i + 1) >> 4,
        bz = (j + 1) >> 4,
        b = bx + bz * stride
      const tx = du === 0 ? Infinity : ((bx + (sx > 0 ? 1 : 0)) * span - 1 - u0) / du
      const tz = dv === 0 ? Infinity : ((bz + (sz > 0 ? 1 : 0)) * span - 1 - v0) / dv
      const edge = Math.min(end, tx, tz)
      const y0 = o[1] + r[1] * t,
        y1 = o[1] + r[1] * edge
      if (Math.min(y0, y1) > hi[b] * 0.001 + 1e-12 || Math.max(y0, y1) < lo[b] * 0.001 - 1e-12) {
        if (edge >= end) break
        // Jump to the next block, explicitly crossing the winning axis
        // even when roundoff places the point on the previous side.
        i = tx <= tz ? (sx > 0 ? (bx + 1) * span - 1 : bx * span - 2) : Math.floor(u0 + edge * du)
        j = tz <= tx ? (sz > 0 ? (bz + 1) * span - 1 : bz * span - 2) : Math.floor(v0 + edge * dv)
        t = edge
        continue
      }
      const a = texel(i, j),
        b10 = texel(i + 1, j),
        c = texel(i + 1, j + 1),
        b01 = texel(i, j + 1)
      const h = samples[a] * 0.001,
        diag = samples[c] * 0.001
      let nearest = Infinity,
        triangle = 0,
        hu = 0,
        hv = 0
      for (let f = 0; f < 2; f++) {
        const side = samples[f ? b01 : b10] * 0.001
        const u = f ? diag - side : side - h,
          v = f ? side - h : diag - side
        const denominator = r[1] - du * u - dv * v
        if (denominator === 0) continue
        const distance = (h - o[1] + (u0 - i) * u + (v0 - j) * v) / denominator
        if (!(
          distance > min &&
          distance < max &&
          distance < nearest &&
          distance <= end &&
          distance >= t - 1e-11
        ))
          continue
        const s = u0 + du * distance - i,
          q = v0 + dv * distance - j
        if (s < -1e-10 || s > 1 + 1e-10 || q < -1e-10 || q > 1 + 1e-10 || (f ? s - q : q - s) > 1e-10)
          continue
        nearest = distance
        triangle = f
        hu = u
        hv = v
      }
      if (nearest !== Infinity) {
        const s = u0 + du * nearest - i,
          q = v0 + dv * nearest - j
        const p =
          samples[a + 1] * (1 - Math.max(s, q)) +
          samples[c + 1] * Math.min(s, q) +
          samples[(triangle ? b01 : b10) + 1] * Math.abs(s - q)
        const x0 = x + (i + 0.5) * dx,
          z0 = -d - (j + 0.5) * dz
        const a0: Vec = [x0, h, z0],
          c0: Vec = [x0 + dx, diag, z0 - dz]
        const side: Vec = triangle
          ? [x0, samples[b01] * 0.001, z0 - dz]
          : [x0 + dx, samples[b10] * 0.001, z0]
        return {
          t: nearest,
          pressure: p / 255,
          face: {
            id: first + 2 * ((j + 1) * (columns + 1) + i + 1) + triangle,
            a: a0,
            b: triangle ? c0 : side,
            c: triangle ? side : c0,
            normal: unit([-hu / dx, 1, hv / dz]),
            material: pressedSnow,
            light: -1,
          },
        }
      }
      const nextX = du === 0 ? Infinity : (i + (sx > 0 ? 1 : 0) - u0) / du
      const nextZ = dv === 0 ? Infinity : (j + (sz > 0 ? 1 : 0) - v0) / dv
      if (nextX <= nextZ) i += sx
      if (nextZ <= nextX) j += sz
      t = Math.min(nextX, nextZ)
    }
    return null
  }
  return intersect
}
