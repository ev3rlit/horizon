import { indexAt, validate, weightAt, type Boundary, type Grid, type Point2 } from './grid.js'
import { components, threshold, type ComponentOptions } from './neighborhood.js'

/** Squared-distance lower envelopes. Ties retain the smallest row-major site.
 * Distances are exact on rectangular lattices, before any Float32 adapter conversion. */
export function distanceField(g: Grid, cut: number, repeat = false) {
  const { width: columns, height: rows, spacing: [dx, dy] = [1, 1] } = g
  const active = threshold(g, cut)
  const aspect = (dy / dx) ** 2
  if (!Number.isFinite(aspect) || !aspect) throw RangeError('distance.range')
  if (!active.some(Boolean)) return null
  const costs = Float64Array.from(active, (v) => (v ? 0 : Infinity))
  const keys = Uint32Array.from(costs, (_, i) => i)
  const length = 3 * Math.max(rows, columns)
  const sites = new Int32Array(length),
    starts = new Float64Array(length)
  const weights = new Float64Array(length),
    ids = new Uint32Array(length)
  function line(base: number, stride: number, count: number, scale: number) {
    const extra = repeat ? count : 0
    let top = -1
    for (let i = -extra; i < count + extra; i++) {
      const at = base + ((i + count) % count) * stride,
        cost = costs[at],
        key = keys[at]
      if (!Number.isFinite(cost)) continue
      let start = -Infinity
      for (; top >= 0; top--) {
        const j = sites[top]
        const crossing = ((cost - weights[top]) / scale + (i - j) * (i + j)) / (2 * (i - j))
        start = key < ids[top] ? Math.ceil(crossing) : Math.floor(crossing) + 1
        if (start > starts[top]) break
      }
      top++
      starts[top] = top ? start : -Infinity
      sites[top] = i
      weights[top] = cost
      ids[top] = key
    }
    if (top < 0) return
    for (let x = 0, j = 0; x < count; x++) {
      while (j < top && starts[j + 1] <= x) j++
      costs[base + x * stride] = weights[j] + scale * (sites[j] - x) ** 2
      keys[base + x * stride] = ids[j]
    }
  }
  for (let y = 0; y < rows; y++) line(y * columns, 1, columns, 1)
  for (let x = 0; x < columns; x++) line(x, columns, rows, aspect)

  for (let i = 0; i < costs.length; i++) costs[i] = dx * Math.sqrt(costs[i])
  return { ...g, values: costs, keys }
}
export const cross: readonly Point2[] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
export type Morphology = 'erode' | 'dilate' | 'open' | 'close' | 'boundary'
/** Flat binary morphology. Excluded samples are not treated as a measured background.
 * The 'zero' option declares background beyond the finite chart. */
export function morphology(
  g: Grid,
  op: Morphology,
  stencil: readonly Point2[] = cross,
  boundary: Boundary | 'zero' = 'zero',
): Grid {
  const n = validate(g)
  if (
    stencil.length === 0 ||
    stencil.some((p) => p.length !== 2 || p.some((x) => !Number.isSafeInteger(x)))
  )
    throw RangeError('morphology.stencil')
  if (op === 'open' || op === 'close') {
    const order = op === 'open' ? (['erode', 'dilate'] as const) : (['dilate', 'erode'] as const)
    return morphology(morphology(g, order[0], stencil, boundary), order[1], stencil, boundary)
  }
  const values = new Float64Array(n),
    mask = new Uint8Array(n)
  const dilation = op === 'dilate',
    sign = dilation ? -1 : 1
  for (let i = 0; i < n; i++) {
    if (!weightAt(g, i)) continue
    let v = dilation ? -Infinity : Infinity
    for (const [u, w] of stencil) {
      const k = indexAt(
        g,
        (i % g.width) + sign * u,
        Math.floor(i / g.width) + sign * w,
        boundary === 'zero' ? 'valid' : boundary,
      )
      if (!weightAt(g, k) && !(k < 0 && boundary === 'zero')) {
        v = NaN
        break
      }
      const t = k < 0 ? 0 : g.values[k]
      v = dilation ? Math.max(v, t) : Math.min(v, t)
    }
    if (Number.isFinite(v)) {
      mask[i] = 1
      values[i] = op === 'boundary' ? g.values[i] - v : v
    }
  }
  return { ...g, mask, values }
}

export function shapes(g: Grid, cut: number, options: ComponentOptions = {}) {
  const { ids, labels } = components(g, cut, options),
    [dx, dy] = g.spacing ?? [1, 1]
  const sums = new Map(ids.map((id) => [id, { n: 0, x: 0, y: 0, xx: 0, xy: 0, yy: 0, p: 0 }]))
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] < 0) continue
    const a = sums.get(labels[i])!,
      u = i % g.width,
      v = Math.floor(i / g.width),
      x = u * dx,
      y = v * dy
    const px = x - a.x,
      py = y - a.y
    a.n++
    a.x += px / a.n
    a.y += py / a.n
    a.xx += px * (x - a.x)
    a.xy += px * (y - a.y)
    a.yy += py * (y - a.y)
    for (let j = 1; j < cross.length; j++) {
      const [h, k] = cross[j],
        q = indexAt(g, u + h, v + k, options.repeat ? 'repeat' : 'valid')
      if (q < 0 || labels[q] !== labels[i]) a.p += h ? dy : dx
    }
  }
  return ids.map((id) => {
    const { n, p, xx, yy, xy } = sums.get(id)!,
      area = n * dx * dy
    const total = xx + yy,
      d = Math.hypot(xx - yy, 2 * xy)
    return {
      id,
      area,
      perimeter: p,
      diameter: 2 * Math.sqrt(area / Math.PI),
      compactness: p ? (4 * Math.PI * area) / (p * p) : null,
      elongation: total > d && !options.repeat ? Math.sqrt((total + d) / (total - d)) : null,
    }
  })
}
