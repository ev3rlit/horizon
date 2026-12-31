// Independent panel specification. No product, hit, filtering or subdivision imports.
// Two rolling rows emit every pair of triangles, including the nonseparable cell diagonal.
// Integrate the height of each affine triangle for a full 2D convergence check.
import { createHash } from 'node:crypto'
export function uniformPanel(n) {
  const u = new Float64Array(n + 1),
    v = new Float64Array(n + 1)
  const shape = (x) => (1 - (2 * x - 1) ** 2) ** 2
  const fall = (y) => (y - 1) ** 2
  function average(x, fn) {
    return (fn(Math.min(1, x + 0.000125)) + fn(Math.max(0, x - 0.000125))) * 0.5
  }
  for (let i = 0; i <= n; i++) {
    u[i] = average(i / n, shape)
    v[i] = average(i / n, fall)
  }
  // Four fixed-width taps factor into two one-dimensional averages here.
  const rows = [new Float64Array(n + 1), new Float64Array(n + 1)]
  const edges = Array.from({ length: 4 }, () => new Float64Array(n + 1))
  const hash = createHash('sha256')
  let cells = 0,
    volume = 0,
    delta = 0
  for (let j = 0; j <= n; j++) {
    const a = rows[j & 1],
      b = rows[(j + 1) & 1]
    for (let i = 0; i <= n; i++) a[i] = -0.004 * u[i] * v[j]
    hash.update(a)
    if (j === 0) edges[0].set(a)
    if (j === n) edges[2].set(a)
    edges[1][j] = a[n]
    edges[3][j] = a[0]
    if (j === 0) continue
    let sum = 0
    for (let i = 0; i < n; i++) {
      const p = b[i],
        q = b[i + 1],
        r = a[i + 1],
        s = a[i]
      sum += p + q + r + (p + r + s)
      delta = Math.max(delta, Math.abs(p + r - (q + s)))
      cells++
    }
    volume += sum
  }
  return {
    edges,
    report: {
      n,
      triangles: cells * 2,
      volumeM3: -volume / (6 * cells),
      maxDiagonal: delta,
      scratchBytes: 8 * (n + 1) * 8,
      hash: hash.digest('hex'),
    },
  }
}
