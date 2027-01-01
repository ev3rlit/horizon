import { validate, weightAt, type Grid } from './grid.js'

export type Lifetime = Readonly<{ birth: number; death: number | null; seed: number }>
type Curve = Readonly<{ level: number; components: number; holes: number; euler: number }>
/** Zero-dimensional persistence of either foreground (descending, 4-neighbors)
 * or its planar dual (ascending, 8-neighbors plus the exterior).
 * Insert all equal-valued vertices before attaching edges. Root age, then global
 * seed index, decides every merge independently of neighborhood traversal. */
function sweep(g: Grid, order: Int32Array, dual: boolean) {
  const n = order.length,
    exterior = n
  const roots = new Int32Array(n + 1).fill(-1)
  roots[exterior] = exterior
  const intervals: Lifetime[] = []
  function root(i: number) {
    while (roots[i] !== i) {
      roots[i] = roots[roots[i]]
      i = roots[i]
    }
    return i
  }
  function older(a: number, b: number) {
    if (a === exterior || b === exterior) return a === exterior
    const delta = g.values[a] - g.values[b]
    return delta === 0 ? a < b : dual ? delta < 0 : delta > 0
  }
  function join(i: number, j: number, level: number) {
    if (roots[j] < 0) return
    let a = root(i),
      b = root(j)
    if (a === b) return
    if (!older(a, b)) {
      const swap = a
      a = b
      b = swap
    }
    roots[b] = a
    if (g.values[b] === level) return
    // The complement at threshold t uses values strictly below t.
    intervals.push(
      dual
        ? { birth: level, death: g.values[b], seed: b }
        : { birth: g.values[b], death: level, seed: b },
    )
  }
  const { width, height } = g
  for (let i = 0; i < n;) {
    const level = g.values[order[i]]
    let j = i
    while (j < n && g.values[order[j]] === level) {
      roots[order[j]] = order[j]
      j++
    }
    for (; i < j; i++) {
      const k = order[i],
        x = k % width,
        y = Math.floor(k / width)
      if (dual && (x === 0 || x === width - 1 || y === 0 || y === height - 1)) join(k, exterior, level)
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if ((!u && !v) || (!dual && u * v)) continue
          if (x + u < 0 || x + u >= width || y + v < 0 || y + v >= height) continue
          join(k, k + u + v * width, level)
        }
    }
  }
  if (!dual)
    for (let i = 0; i < n; i++)
      if (roots[i] === i) intervals.push({ birth: g.values[i], death: null, seed: i })
  return intervals.sort((a, b) => b.birth - a.birth || a.seed - b.seed)
}
export type TopologyOptions = {
  dimension?: number
  repeat?: boolean
  connectivity?: 4 | 8
  complex?: 'grid' | 'general'
}
export function topology(g: Grid, options: TopologyOptions = {}) {
  if (
    (options.dimension ?? 2) !== 2 ||
    options.repeat ||
    (options.connectivity ?? 4) !== 4 ||
    (options.complex ?? 'grid') !== 'grid'
  )
    return { state: 'unsupported', reason: 'planarGrid' } as const
  const n = validate(g)
  for (let i = 0; i < n; i++)
    if (!weightAt(g, i)) return { state: 'need', reason: 'completeGrid' } as const
  const order = Int32Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => g.values[b] - g.values[a] || a - b,
  )
  const components = sweep(g, order, false)
  const changes = new Map<number, [number, number]>()
  for (const k of order) if (!changes.has(g.values[k])) changes.set(g.values[k], [0, 0])
  const holes = sweep(g, order.reverse(), true)
  for (const [axis, list] of [components, holes].entries()) {
    for (const { birth, death } of list) {
      changes.get(birth)![axis]++
      if (death !== null) changes.get(death)![axis]--
    }
  }
  const curve: Curve[] = []
  let b0 = 0,
    b1 = 0
  for (const [level, [d0, d1]] of changes) {
    b0 += d0
    b1 += d1
    curve.push({ level, components: b0, holes: b1, euler: b0 - b1 })
  }
  return { state: 'ok', components, holes, curve } as const
}
type Profile = Extract<ReturnType<typeof topology>, { state: 'ok' }>
/** Integrate Betti-number discrepancies over the union of the two level grids. */
export function topologicalDistance(a: Profile, b: Profile) {
  const levels = [...new Set([...a.curve, ...b.curve].map((p) => p.level))].sort((x, y) => y - x)
  const ia = [0, 0]
  let components = 0,
    holes = 0
  for (let i = 0; i + 1 < levels.length; i++) {
    const [left, right] = [a, b].map((p, j) => {
      while (ia[j] < p.curve.length && p.curve[ia[j]].level >= levels[i]) ia[j]++
      return p.curve[ia[j] - 1] ?? { components: 0, holes: 0 }
    })
    const width = levels[i] - levels[i + 1]
    components += width * Math.abs(left.components - right.components)
    holes += width * Math.abs(left.holes - right.holes)
  }
  return { components, holes, total: components + holes }
}
