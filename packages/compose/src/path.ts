export type Point = { x: number; y: number }
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export function path(controls: [number, number][], samples = 28) {
  if (!Number.isSafeInteger(samples) || samples <= 0 || controls.length < 2) throw Error('Invalid path')

  const knots = controls.map(([x, y]) => ({ x, y }))
  const points = [knots[0]],
    lengths = [0]
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[Math.max(i - 1, 0)],
      b = knots[i],
      c = knots[i + 1],
      d = knots[Math.min(i + 2, knots.length - 1)]
    for (let j = 1; j <= samples; j++) {
      const t = j / samples
      const mix = (k: 'x' | 'y') =>
        b[k] +
        0.5 *
          t *
          (c[k] -
            a[k] +
            t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])))
      const p = { x: mix('x'), y: mix('y') }
      const segment = distance(points.at(-1)!, p)
      if (!(segment > 0) || !Number.isFinite(segment)) throw Error('Degenerate path')
      lengths.push(lengths.at(-1)! + segment)
      points.push(p)
    }
  }
  const length = lengths.at(-1)!
  const curve = { length, points, lengths }
  return curve
}
export function pointAt(
  { length, points, lengths }: { length: number; points: Point[]; lengths: number[] },
  d: number,
) {
  d = Math.max(0, Math.min(length, d))
  let lo = 0,
    hi = points.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (lengths[m] < d) lo = m
    else hi = m
  }
  const s = (d - lengths[lo]) / (lengths[hi] - lengths[lo])
  const a = points[lo],
    b = points[hi]
  return { x: a.x + s * (b.x - a.x), y: a.y + s * (b.y - a.y) }
}
