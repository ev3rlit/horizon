import { validate, weightAt, indexAt, type Grid, type Boundary } from './grid.js'

export const central = (left: number, right: number, spacing: number) => (right - left) / (2 * spacing)
export function gradient(g: Grid, edge: Boundary = 'valid') {
  const n = validate(g)
  const [dx, dy] = g.spacing ?? [1, 1]
  const plane = () => ({ ...g, values: new Float64Array(n), mask: new Uint8Array(n) })
  const x = plane(),
    y = plane(),
    magnitude = plane(),
    laplacian = plane()
  const v = g.values
  for (let k = 0; k < n; k++) {
    if (!weightAt(g, k)) continue
    const i = k % g.width,
      j = Math.floor(k / g.width)
    const a = indexAt(g, i - 1, j, edge),
      b = indexAt(g, i + 1, j, edge),
      c = indexAt(g, i, j - 1, edge),
      d = indexAt(g, i, j + 1, edge)
    if (weightAt(g, a) && weightAt(g, b)) {
      x.mask[k] = 1
      x.values[k] = central(v[a], v[b], dx)
    }
    if (weightAt(g, c) && weightAt(g, d)) {
      y.mask[k] = 1
      y.values[k] = central(v[c], v[d], dy)
    }
    if (x.mask[k] && y.mask[k]) {
      magnitude.mask[k] = laplacian.mask[k] = 1
      magnitude.values[k] = Math.hypot(x.values[k], y.values[k])
      laplacian.values[k] = (v[a] + v[b] - 2 * v[k]) / dx ** 2 + (v[c] + v[d] - 2 * v[k]) / dy ** 2
    }
  }
  return { x, y, magnitude, laplacian }
}

export function threshold(g: Grid, cut: number, below = false) {
  const n = validate(g)
  if (!Number.isFinite(cut)) throw RangeError('threshold.cut')
  return Uint8Array.from({ length: n }, (_, i) =>
    Number(!!weightAt(g, i) && (below ? g.values[i] <= cut : g.values[i] >= cut)),
  )
}

export type ComponentOptions = { connectivity?: 4 | 8; repeat?: boolean; below?: boolean }
/** Stable zero-based component IDs equal the least global sample index. -1 is background. */
export function components(
  g: Grid,
  cut: number,
  { connectivity = 4, repeat = false, below = false }: ComponentOptions = {},
) {
  if (connectivity !== 4 && connectivity !== 8) throw RangeError('components.connectivity')
  const active = threshold(g, cut, below),
    n = active.length
  const labels = new Int32Array(n).fill(-1),
    queue = new Int32Array(n),
    sizes: number[] = [],
    ids: number[] = []
  for (let k = 0; k < n; k++) {
    if (!active[k] || labels[k] !== -1) continue
    labels[k] = k
    queue[0] = k
    let size = 1
    for (let p = 0; p < size; p++) {
      const x = queue[p] % g.width,
        y = Math.floor(queue[p] / g.width)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          if (connectivity === 4 && i * j) continue
          const q = indexAt(g, x + i, y + j, repeat ? 'repeat' : 'valid')
          if (q >= 0 && active[q] && labels[q] === -1) {
            queue[size++] = q
            labels[q] = k
          }
        }
    }
    ids.push(k)
    sizes.push(size)
  }
  return { count: ids.length, ids, labels, sizes }
}
