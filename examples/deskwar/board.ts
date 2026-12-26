/** Coordinates shared by scene layout, navigation and orders. @module */
export type Point = { x: number; z: number }
export const point = (x: number, z: number) => ({ x, z })
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z)
export const clamp = (v: number, r: number) => Math.max(-r, Math.min(r, v))
export const pads = [point(-7, -3.55), point(0, 0.1), point(7, 3.55)]
export const spill = point(-0.9, 3.1)
export const props = {
  keyboard: { x: -5, z: -8.4, w: 13, d: 4.5 },
  notebook: { x: 5.5, z: 7.8, w: 8, d: 4.6 },
  ruler: { x: 3.6, z: -5.65, w: 7, d: 1.05 },
  cup: { x: -3.1, z: 2.85, w: 2.65, d: 2.65 },
  notes: { x: 3.4, z: -1.55, w: 2.6, d: 2.45 },
}
const blocks = Object.values(props).map(({ x, z, w, d }) => ({ x, z, a: w / 2 + 0.52, b: d / 2 + 0.52 }))
const inside = (p: Point, r: (typeof blocks)[number]) =>
  Math.abs(p.x - r.x) < r.a && Math.abs(p.z - r.z) < r.b
export function floor(p: Point): Point {
  const q = point(clamp(p.x, 13), clamp(p.z, 6.6))
  if (!blocks.some((r) => inside(q, r))) return q
  const exits = blocks.flatMap((r) =>
    [-1, 1].flatMap((s) => [point(r.x + s * (r.a + 0.001), q.z), point(q.x, r.z + s * (r.b + 0.001))]),
  )
  return exits
    .filter((v) => Math.abs(v.x) <= 13 && Math.abs(v.z) <= 6.6 && !blocks.some((r) => inside(v, r)))
    .sort((a, b) => distance(a, q) - distance(b, q))[0]
}
// Clip the movement segment against each expanded prop footprint.
export function clear(from: Point, to: Point) {
  return !blocks.some((r) => {
    let lo = 0,
      hi = 1
    for (const axis of ['x', 'z'] as const) {
      const delta = to[axis] - from[axis],
        pos = from[axis] - r[axis],
        radius = axis === 'x' ? r.a : r.b
      if (Math.abs(delta) < 1e-8) {
        if (Math.abs(pos) >= radius) return false
        continue
      }
      const a = (-radius - pos) / delta,
        b = (radius - pos) / delta
      lo = Math.max(lo, Math.min(a, b))
      hi = Math.min(hi, Math.max(a, b))
    }
    return hi - lo > 1e-7
  })
}
const corners = blocks
  .flatMap((r) =>
    [-1, 1].flatMap((i) => [-1, 1].map((j) => point(r.x + i * (r.a + 0.03), r.z + j * (r.b + 0.03)))),
  )
  .filter((p) => distance(p, floor(p)) === 0)
const graph = corners.map((p) => corners.map((q) => (clear(p, q) ? distance(p, q) : Infinity)))
// Shortest visible next corner. Destinations may be moving opponents.
export function waypoint(start: Point, end: Point) {
  if (clear(start, end)) return end
  const cost = corners.map((p) => (clear(p, end) ? distance(p, end) : Infinity))
  const left = new Set(corners.keys())
  while (left.size) {
    let next = -1
    for (const i of left) if (next === -1 || cost[i] < cost[next]) next = i
    left.delete(next)
    for (const j of left) cost[j] = Math.min(cost[j], cost[next] + graph[next][j])
  }
  let best = Infinity,
    step = start
  corners.forEach((p, i) => {
    const d = distance(start, p)
    if (d > 0.001 && cost[i] + d < best && clear(start, p)) {
      best = cost[i] + d
      step = p
    }
  })
  return step
}
