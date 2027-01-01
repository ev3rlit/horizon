import {
  bounds,
  indexAt,
  validate,
  weightAt,
  type Box,
  type Grid,
  type Boundary,
  type Point2,
} from './grid.js'
import { gradient } from './neighborhood.js'
import { pairs } from './moments.js'
import { entropy } from './distribution.js'
export function hessian(g: Grid, edge: Boundary = 'valid') {
  const n = validate(g)
  const [dx, dy] = g.spacing ?? [1, 1],
    v = g.values
  const plane = () => ({ ...g, values: new Float64Array(n), mask: new Uint8Array(n) })
  const xx = plane(),
    xy = plane(),
    yy = plane()
  for (let k = 0; k < n; k++) {
    if (!weightAt(g, k)) continue
    const at = (u: number, v: number) => indexAt(g, (k % g.width) + u, Math.floor(k / g.width) + v, edge)
    const a = at(-1, 0),
      b = at(1, 0),
      c = at(0, -1),
      d = at(0, 1)
    if (weightAt(g, a) && weightAt(g, b)) {
      xx.values[k] = (v[a] + v[b] - 2 * v[k]) / dx ** 2
      xx.mask[k] = 1
    }
    if (weightAt(g, c) && weightAt(g, d)) {
      yy.values[k] = (v[c] + v[d] - 2 * v[k]) / dy ** 2
      yy.mask[k] = 1
    }
    const p = at(-1, -1),
      q = at(1, 1),
      r = at(-1, 1),
      s = at(1, -1)
    if ([p, q, r, s].every((i) => weightAt(g, i) > 0)) {
      xy.values[k] = (v[p] + v[q] - v[r] - v[s]) / (4 * dx * dy)
      xy.mask[k] = 1
    }
  }
  return { xx, xy, yy }
}
const axisAngle = (x: number, y: number, axis: boolean) => {
  const k = axis ? 2 : 1
  return ((Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI)) / k
}
/** Orientation uses a π-period for lines, 2π for vectors. */
export function orientation(
  angles: ArrayLike<number>,
  weights?: ArrayLike<number>,
  bins = 12,
  axis = true,
) {
  if ((weights && weights.length !== angles.length) || !Number.isSafeInteger(bins) || bins < 1)
    throw RangeError('angle.inputs')
  const mass = Array<number>(bins).fill(0)
  let w = 0,
    c = 0,
    s = 0
  for (let i = 0; i < angles.length; i++) {
    const q = weights?.[i] ?? 1,
      a = angles[i] * (axis ? 2 : 1)
    if (!Number.isFinite(q) || q < 0 || !Number.isFinite(a)) throw RangeError('angle.value')
    w += q
    c += q * Math.cos(a)
    s += q * Math.sin(a)
    mass[
      Math.floor(((((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * bins) / (2 * Math.PI)) % bins
    ] += q
  }
  const strength = Math.hypot(c, s)
  const coherence = w ? Math.min(1, strength / w) : null
  return {
    mass,
    entropy: entropy(mass),
    coherence,
    dominant: strength > w * 1e-12 ? axisAngle(c, s, axis) : null,
  }
}
export function alignment(a: number, b: number, axis = true) {
  const dot = Math.cos(a - b)
  return axis ? Math.abs(dot) : dot
}

/** Measure the share of physical gradient energy that survives averaging across complete parallel lines.
 * Axis 0 measures changes across columns (lines along axis 1), using only interior forward differences. */
export function lineSupport(g: Grid, axis: 0 | 1) {
  const n = validate(g)
  if (axis !== 0 && axis !== 1) throw RangeError('line.axis')
  if (g.width < 2 || g.height < 2) return { state: 'undefined', reason: 'neighbors' } as const
  const weight = weightAt(g, 0)
  for (let i = 0; i < n; i++) {
    const w = weightAt(g, i)
    if (!w || !weight) return { state: 'need', reason: 'completeLines' } as const
    if (w !== weight) return { state: 'need', reason: 'uniformWeight' } as const
  }
  function energy(d: 0 | 1) {
    const stride = d === 0 ? 1 : g.width
    const step = g.spacing?.[d] ?? 1
    const span = d === 0 ? g.height : g.width
    const count = (d === 0 ? g.width : g.height) - 1
    let peak = 0,
      total = 0,
      projected = 0
    for (let u = 0; u < count; u++) {
      let sum = 0
      for (let v = 0; v < span; v++) {
        const i = d === 0 ? v * g.width + u : u * g.width + v
        const slope = (g.values[i + stride] - g.values[i]) / step
        sum += slope
        total += slope * slope
      }
      projected += (sum / span) ** 2
      peak = Math.max(peak, Math.abs(sum / span))
    }
    return {
      mean: total / (count * span),
      projected: projected / count,
      span,
      pairs: count * span,
      peak,
    }
  }
  const along = energy(axis)
  const total = along.mean + energy(axis === 0 ? 1 : 0).mean
  if (!Number.isFinite(total) || !Number.isFinite(along.projected)) throw RangeError('line.range')
  if (!total) return { state: 'undefined', reason: 'constant' } as const
  const share = along.mean / total
  return {
    state: 'ok',
    value: Math.min(share, along.projected / total),
    details: { axis, share, span: along.span, pairs: along.pairs, peak: along.peak / Math.sqrt(total) },
  } as const
}

export function structureTensor(g: Grid, edge: Boundary = 'valid', region?: Box) {
  const { x, y, magnitude } = gradient(g, edge)
  const [[left, top], [right, bottom]] = bounds(g, region)
  let xx = 0,
    xy = 0,
    yy = 0,
    mass = 0
  for (let j = top; j < bottom; j++)
    for (let i = left; i < right; i++) {
      const k = j * g.width + i
      const w = weightAt(magnitude, k)
      mass += w
      xx += w * x.values[k] ** 2
      xy += w * x.values[k] * y.values[k]
      yy += w * y.values[k] ** 2
    }
  if (!mass) return null
  xx /= mass
  xy /= mass
  yy /= mass
  const sum = xx + yy,
    contrast = Math.hypot(xx - yy, 2 * xy)
  const anisotropy = sum ? Math.min(1, contrast / sum) : null
  return {
    xx,
    xy,
    yy,
    anisotropy,
    isotropy: anisotropy === null ? null : 1 - anisotropy,
    orientation: contrast > 1e-12 * sum ? axisAngle(xx - yy, 2 * xy, true) : null,
  }
}

/** Compare the wrap step with ordinary adjacent steps. No copies of seam samples. */
export function seam(g: Grid) {
  validate(g)
  const [dx, dy] = g.spacing ?? [1, 1]
  function axis(horizontal: boolean) {
    let border = 0,
      inner = 0,
      bw = 0,
      iw = 0
    const n = horizontal ? g.width : g.height
    if (n > 1)
      for (let k = 0; k < g.values.length; k++) {
        const x = k % g.width,
          y = Math.floor(k / g.width)
        const j = indexAt(g, x + Number(horizontal), y + Number(!horizontal), 'repeat')
        if (!weightAt(g, k) || !weightAt(g, j)) continue
        const w = weightAt(g, k),
          d = w * Math.abs(g.values[k] - g.values[j])
        if ((horizontal ? x : y) === n - 1) {
          border += d
          bw += w
        } else {
          inner += d
          iw += w
        }
      }
    const boundary = bw ? border / bw : null,
      interior = iw ? inner / iw : null
    return {
      boundary,
      interior,
      gradient: boundary === null ? null : boundary / (horizontal ? dx : dy),
      ratio: boundary !== null && interior ? boundary / interior : null,
    }
  }
  return { x: axis(true), y: axis(false) }
}
export function periodicity(g: Grid, minCorrelation = 0.22): readonly [number | null, number | null] {
  validate(g)
  function peak(axis: 0 | 1) {
    const step = g.spacing?.[axis] ?? 1,
      limit = Math.floor((axis === 0 ? g.width : g.height) / 2)
    let last = 1,
      previous = 1
    for (let k = 1; k <= limit; k++) {
      const d: Point2 = axis ? [0, k * step] : [k * step, 0]
      const r = pairs(g, g, d).correlation
      if (r === null) return null
      if (last > previous + 1e-12 && last >= r - 1e-12 && last >= minCorrelation) return (k - 1) * step
      previous = last
      last = r
    }
    return null
  }
  return [peak(0), peak(1)]
}
