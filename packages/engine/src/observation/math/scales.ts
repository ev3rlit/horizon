import { indexAt, validate, weightAt, type Grid, type Boundary, type Point2 } from './grid.js'
import { moments, pairs } from './moments.js'
import { components, threshold } from './neighborhood.js'
import { logSlope } from './fourier.js'
const kernel = [1, 4, 6, 4, 1]
/** Binomial five-tap low pass, centered on samples. Only complete neighborhoods contribute. */
export function smooth(g: Grid, edge: Boundary = 'clamp'): Grid {
  const n = validate(g)
  function pass(a: Grid, axis: number): Grid {
    const values = new Float64Array(n),
      mask = new Uint8Array(n)
    for (let k = 0; k < n; k++) {
      let sum = 0
      for (let t = -2; t <= 2; t++) {
        const j = indexAt(
          a,
          (k % a.width) + (axis ? 0 : t),
          Math.floor(k / a.width) + (axis ? t : 0),
          edge,
        )
        if (!weightAt(a, j)) {
          sum = NaN
          break
        }
        sum += a.values[j] * kernel[t + 2]
      }
      if (Number.isFinite(sum)) {
        values[k] = sum / 16
        mask[k] = 1
      }
    }
    return { ...a, values, mask }
  }
  return pass(pass(g, 0), 1)
}
export function haar(g: Grid) {
  const n = validate(g)
  if (g.width % 2 || g.height % 2) throw RangeError('haar.odd')
  for (let k = 0; k < n; k++) if (!weightAt(g, k)) throw RangeError('haar.incomplete')
  const width = g.width / 2,
    height = g.height / 2
  const [low, x, y, xy] = Array.from({ length: 4 }, () => new Float64Array(n / 4))
  for (let k = 0; k < n / 4; k++) {
    const j = 2 * (k % width) + 2 * Math.floor(k / width) * g.width
    const a = g.values[j],
      b = g.values[j + 1],
      c = g.values[j + g.width],
      d = g.values[j + g.width + 1]
    low[k] = (a + b + c + d) / 2
    x[k] = (a - b + c - d) / 2
    y[k] = (a + b - c - d) / 2
    xy[k] = (a - b - c + d) / 2
  }
  return { width, height, low, x, y, xy }
}
function half(g: Grid, edge: Boundary): Grid {
  if (g.width % 2 || g.height % 2) throw RangeError('pyramid.odd')
  const f = smooth(g, edge),
    width = g.width / 2,
    height = g.height / 2
  const n = width * height,
    [dx, dy] = g.spacing ?? [1, 1]
  const values = new Float64Array(n),
    mask = new Uint8Array(n),
    weight = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const i = 2 * (k % width) + 2 * Math.floor(k / width) * g.width
    values[k] = f.values[i]
    mask[k] = Number(!!weightAt(f, i))
    weight[k] =
      weightAt(g, i) + weightAt(g, i + 1) + weightAt(g, i + g.width) + weightAt(g, i + g.width + 1)
  }
  return { values, width, height, spacing: [2 * dx, 2 * dy], mask, weight }
}
function residual(g: Grid, f: Grid, edge: Boundary): Grid {
  const values = new Float64Array(g.values.length),
    mask = new Uint8Array(g.values.length)
  for (let k = 0; k < values.length; k++) {
    const u = k % g.width,
      v = Math.floor(k / g.width)
    let sum = 0
    for (let j = 0; j <= v % 2; j++)
      for (let i = 0; i <= u % 2; i++) {
        const p = indexAt(f, Math.floor(u / 2) + i, Math.floor(v / 2) + j, edge)
        if (!weightAt(f, p)) sum = NaN
        else sum += f.values[p] / ((1 + (u % 2)) * (1 + (v % 2)))
      }
    if (Number.isFinite(sum) && weightAt(g, k)) {
      mask[k] = 1
      values[k] = g.values[k] - sum
    }
  }
  return { ...g, values, mask }
}
export function pyramid(g: Grid, depth: number, edge: Boundary = 'clamp') {
  validate(g)
  if (!Number.isSafeInteger(depth) || depth < 0) throw RangeError('pyramid.depth')
  const levels = [g],
    residuals: Grid[] = []
  for (let i = 0; i < depth; i++) {
    const next = half(levels[i], edge)
    residuals.push(residual(levels[i], next, edge))
    levels.push(next)
  }
  return { levels, residuals }
}
/** One result per physical scale. Never pool repeated observations as independent samples. */
export function scaleStatistics(levels: readonly Grid[], lag: Point2) {
  return levels.map((g) => ({
    step: g.spacing ?? [1, 1],
    statistics: moments(g),
    pairs: pairs(g, g, lag),
  }))
}
/** Regional mean dispersion is a stationarity diagnostic, not proof of stationarity. */
export function regionalVariation(g: Grid, side: number) {
  if (!Number.isInteger(side) || side < 1) throw RangeError('region.side')
  validate(g)
  const a: number[] = [],
    weights: number[] = []
  for (let j = 0; j < g.height; j += side)
    for (let i = 0; i < g.width; i += side) {
      let mass = 0,
        mean = 0
      for (let y = j; y < Math.min(j + side, g.height); y++)
        for (let x = i; x < Math.min(i + side, g.width); x++) {
          const k = x + y * g.width,
            w = weightAt(g, k)
          if (!w) continue
          mass += w
          mean += (g.values[k] - mean) * (w / mass)
        }
      if (!mass) continue
      a.push(mean)
      weights.push(mass)
    }
  return a.length ? moments({ values: a, width: a.length, height: 1, weight: weights }).variance : null
}
/** Report parent-child intersections, retaining splits and merges. No identity inferred across gaps. */
export function scaleLinks(levels: readonly Grid[], cut: number) {
  const labels = levels.map((g) => components(g, cut))
  const links: { level: number; child: number; parent: number; overlap: number }[] = []
  for (let i = 1; i < levels.length; i++) {
    const a = levels[i - 1],
      b = levels[i]
    if (a.width !== b.width * 2 || a.height !== b.height * 2) throw RangeError('scale.shape')
    const table = new Map<string, number>()
    for (let k = 0; k < a.values.length; k++) {
      const child = labels[i - 1].labels[k],
        parent = labels[i].labels[Math.floor((k % a.width) / 2) + Math.floor(k / a.width / 2) * b.width]
      if (child < 0 || parent < 0) continue
      const key = child + '/' + parent,
        index = table.get(key)
      if (index === undefined) {
        table.set(key, links.length)
        links.push({ level: i, child, parent, overlap: 1 })
      } else links[index].overlap++
    }
  }
  return { sizes: labels.map((l) => l.sizes), links }
}
export function boxDimension(g: Grid, cut: number, scales: readonly number[]) {
  const a = threshold(g, cut)
  if (scales.some((v) => !Number.isSafeInteger(v) || v < 1) || new Set(scales).size !== scales.length)
    throw RangeError('scale.box')
  const counts = scales.map((s) => {
    const ids = new Set<number>()
    for (let i = 0; i < a.length; i++)
      if (a[i])
        ids.add(Math.floor((i % g.width) / s) + Math.ceil(g.width / s) * Math.floor(i / g.width / s))
    return ids.size
  })
  return {
    scales,
    counts,
    dimension: logSlope(
      scales.map((s) => 1 / s),
      counts,
    ),
  }
}
