import { aligned, indexAt, validate, weightAt, type Grid } from './grid.js'
import { hessian } from './orientation.js'

/** A height graph in a metric plane. Horizontal rows advance along the declared south axis. */
export function relief(
  g: Grid,
  options: { outlets?: ArrayLike<number>; northY?: 1 | -1; previous?: Grid; threshold?: number } = {},
) {
  const n = validate(g)
  const { outlets, northY = -1, previous, threshold = 0 } = options
  if (
    (outlets && outlets.length !== n) ||
    (northY !== 1 && northY !== -1) ||
    !(threshold >= 0) ||
    !Number.isFinite(threshold)
  )
    throw RangeError('relief.input')
  if (previous) aligned(g, previous)
  const { width, height, values, spacing: [dx, dy] = [1, 1] } = g
  const slope = new Float64Array(n),
    aspect = new Float64Array(n).fill(-1)
  const valid = new Uint8Array(n),
    ridge = new Uint8Array(n),
    valley = new Uint8Array(n)
  const downstream = new Int32Array(n).fill(-1),
    basin = new Int32Array(n).fill(-1)
  const curvature = new Float64Array(n),
    ruggedness = new Float64Array(n),
    roughness = new Float64Array(n)
  const accumulation = new Float64Array(n)
  const change = previous ? new Float64Array(n) : null
  const { xx, xy, yy } = hessian(g)
  const order: number[] = []
  for (let i = 0; i < n; i++) {
    if (!weightAt(g, i)) continue
    order.push(i)
    accumulation[i] = dx * dy
    const x = i % width,
      y = Math.floor(i / width)
    const at = (u: number, v: number) => indexAt(g, x + u, y + v, 'clamp')
    const a = at(-1, 0),
      b = at(1, 0),
      c = at(0, -1),
      d = at(0, 1)
    if ([a, b, c, d].every((j) => weightAt(g, j) > 0) && width > 1 && height > 1) {
      const u = (values[b] - values[a]) / ((a === i || b === i ? 1 : 2) * dx),
        v = (values[d] - values[c]) / ((c === i || d === i ? 1 : 2) * dy)
      valid[i] = 1
      const m = Math.hypot(u, v)
      slope[i] = (Math.atan(m) * 180) / Math.PI
      if (m > 0) aspect[i] = ((Math.atan2(-u, -northY * v) * 180) / Math.PI + 360) % 360
      if (xy.mask[i]) {
        const p = xx.values[i],
          q = yy.values[i],
          r = xy.values[i]
        const transverse = m ? (v * v * p - 2 * u * v * r + u * u * q) / (m * m) : p + q
        curvature[i] = ((1 + v * v) * p - 2 * u * v * r + (1 + u * u) * q) / (2 * (1 + m * m) ** 1.5)
        ridge[i] = Number(transverse < -threshold)
        valley[i] = Number(transverse > threshold)
      }
    }
    if (change && previous) {
      if (!weightAt(previous, i)) throw RangeError('relief.previous')
      change[i] = values[i] - previous.values[i]
    }
    let best = 0,
      unknown = false,
      squares = 0,
      delta = 0,
      count = 0
    for (let v = -1; v <= 1; v++)
      for (let u = -1; u <= 1; u++) {
        if (!(u || v)) continue
        const k = indexAt(g, x + u, y + v, 'valid')
        if (k < 0) continue
        if (!weightAt(g, k)) {
          unknown = true
          continue
        }
        const drop = values[i] - values[k],
          rate = drop / Math.hypot(u * dx, v * dy)
        if (rate > best) {
          best = rate
          downstream[i] = k
        }
        squares += drop * drop
        delta += drop
        count++
      }
    if (outlets?.[i]) {
      basin[i] = i
      downstream[i] = -1
    } else if (unknown) downstream[i] = -1
    ruggedness[i] = Math.sqrt(squares)
    roughness[i] = count ? Math.sqrt(Math.max(0, squares / count - (delta / count) ** 2)) : 0
  }
  order.sort((a, b) => values[a] - values[b] || a - b)
  for (const k of order) if (downstream[k] >= 0) basin[k] = basin[downstream[k]]
  for (const k of order.reverse()) if (downstream[k] >= 0) accumulation[downstream[k]] += accumulation[k]
  return {
    slope,
    aspect,
    valid,
    downstream,
    basin,
    accumulation,
    curvature,
    curvatureMask: xy.mask.map((v, i) => v && valid[i]),
    ridge,
    valley,
    ruggedness,
    roughness,
    change,
  }
}
