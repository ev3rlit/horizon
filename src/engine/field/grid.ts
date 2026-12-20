import type { Samples } from './buffer.js'

/** Keep fractional indices in the original grid. Translate only integer
 * addresses into the local window to preserve sub-cell precision. */
export type GridReader = (
  values: Samples,
  columns: number,
  rows: number,
  x: number,
  z: number,
  firstColumn?: number,
  firstRow?: number,
) => number

export const nearestGrid: GridReader = (values, columns, _rows, x, z, firstColumn = 0, firstRow = 0) =>
  values[(Math.round(z) - firstRow) * columns + (Math.round(x) - firstColumn)]

function mix(a: number, b: number, t: number) {
  if (a === b || t === 0) return a
  return Math.sign(a) !== Math.sign(b) ? (1 - t) * a + t * b : a + (b - a) * t
}

export const linearGrid: GridReader = (values, columns, rows, x, z, firstColumn = 0, firstRow = 0) => {
  const ix = Math.floor(x),
    iz = Math.floor(z),
    i = ix - firstColumn,
    j = iz - firstRow
  const left = j * columns + i,
    right = i === columns - 1 ? left : left + 1
  const next = j === rows - 1 ? 0 : columns
  return mix(
    mix(values[left], values[right], x - ix),
    mix(values[left + next], values[right + next], x - ix),
    z - iz,
  )
}

// Monotone on each segment, even at cliffs with a flat top. The harmonic
// mean of the two secants is a slope limiter for equal sample spacing.
function slope(a: number, b: number) {
  return a * b > 0 ? (2 * a * b) / (a + b) : 0
}
function cubic(p: number, q: number, r: number, s: number, u: number) {
  const a = slope(q - p, r - q),
    b = slope(r - q, s - r)
  return q + (r - q) * u * u * (3 - 2 * u) + u * (1 - u) * ((1 - u) * a - u * b)
}

// For double precision data the secant products may underflow or overflow
// even when all four inputs are finite. Express slopes relative to the
// central secant, preserving the original cubic on ordinary grids.
function relative(a: number, d: number) {
  return Math.sign(a) !== Math.sign(d) ? 0 : 2 / (1 + d / a)
}
function wideCubic(p: number, q: number, r: number, s: number, u: number): number {
  if (q === r || u === 0) return q
  const d = r - q
  if (!Number.isFinite(d)) return 2 * wideCubic(p / 2, q / 2, r / 2, s / 2, u)
  const a = relative(q - p, d),
    b = relative(s - r, d)
  const t = u * u * (3 - 2 * u) + u * (1 - u) * ((1 - u) * a - u * b)
  return mix(q, r, Math.max(0, Math.min(t, 1)))
}

function interpolator(interpolate: typeof cubic): GridReader {
  return (values, columns, rows, x, z, firstColumn = 0, firstRow = 0) => {
    const ix = Math.floor(x),
      iz = Math.floor(z),
      i = ix - firstColumn,
      j = iz - firstRow
    const left = Math.max(0, i - 1),
      right = Math.min(columns - 1, i + 1),
      end = Math.min(columns - 1, i + 2)
    function row(index: number) {
      const k = Math.min(rows - 1, Math.max(0, index)) * columns
      return interpolate(values[k + left], values[k + i], values[k + right], values[k + end], x - ix)
    }
    return interpolate(row(j - 1), row(j), row(j + 1), row(j + 2), z - iz)
  }
}

// Float32 secant products fit within a double. Pick the kernel once when
// preparing the field, outside the per-sample loop.
export const monotoneFloatGrid = interpolator(cubic)
export const monotoneGrid = interpolator(wideCubic)
