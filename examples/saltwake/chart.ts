export type Point = { x: number; y: number }
export type Lane = 'north' | 'south'
export const lanes: Lane[] = ['north', 'south']
export const waterway = { north: '북쪽 물길', south: '남쪽 물길' }
export const width = 1080,
  height = 600
export const beacon = { x: 962, y: 315 }
export const reefs: Point[] = [
  { x: 201, y: 119 },
  { x: 206, y: 493 },
  { x: 311, y: 301 },
  { x: 499, y: 207 },
  { x: 523, y: 402 },
  { x: 690, y: 302 },
  { x: 806, y: 127 },
  { x: 810, y: 480 },
]
export const vector = ({ x, y }: Point) => [x, 0, y] as const
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
function path(controls: number[][]) {
  const knots = controls.map(([x, y]) => ({ x, y }))
  const points = [knots[0]],
    lengths = [0]
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[Math.max(i - 1, 0)],
      b = knots[i],
      c = knots[i + 1],
      d = knots[Math.min(i + 2, knots.length - 1)]
    for (let j = 1; j <= 28; j++) {
      const t = j / 28
      const mix = (k: 'x' | 'y') =>
        b[k] +
        0.5 *
          t *
          (c[k] -
            a[k] +
            t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])))
      const p = { x: mix('x'), y: mix('y') }
      lengths.push(lengths.at(-1)! + distance(points.at(-1)!, p))
      points.push(p)
    }
  }
  const length = lengths.at(-1)!
  const curve = { length, points, lengths }
  return { ...curve, at: (d: number) => pointAt(curve, d) }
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
export const channels = {
  north: path([
    [-22, 159],
    [108, 177],
    [220, 238],
    [326, 195],
    [423, 105],
    [557, 94],
    [660, 194],
    [769, 238],
    [861, 209],
    [925, 288],
  ]),
  south: path([
    [-22, 441],
    [85, 433],
    [225, 370],
    [336, 409],
    [459, 509],
    [586, 493],
    [651, 412],
    [748, 373],
    [860, 395],
    [925, 331],
  ]),
}
