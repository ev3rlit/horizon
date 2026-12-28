import { sequence } from './planting'
import { perClump, grassyIslands, tillerIntervals, apron, sprayOffset, sprayRows } from './tillers'

// A point source in the herbarium. Canvas coordinates give the same
// silhouette as the atlas. Depth is measured in the same units as x, y.
export type Node = readonly [x: number, y: number, depth: number, width: number, light: number]
type RGB = readonly number[]
type Row = readonly [
  x: number,
  y: number,
  z: number,
  kind: number,
  dx: number,
  dy: number,
  dz: number,
  t: number,
  r: number,
  g: number,
  b: number,
  gene: number,
]
const knots = tillerIntervals + 1
const spacing = 4

export function spray(patterns: Float32Array, id: number, size: number, seed: number) {
  if (id < grassyIslands || id >= 16) throw Error('Not a broadleaf specimen')
  // Use a separate stream. The recorded depth of a leaf must never change
  // the shape of that or any subsequent island in the distant atlas.
  const random = sequence((seed ^ 0x4c5054) + id * 973)
  const rows: Row[] = []
  const tips: Row[] = []
  const begin = sprayOffset + (id - grassyIslands) * sprayRows
  const depth = (span: number) => (random() - 0.5) * span
  function row(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    kind: number,
    t: number,
    color: RGB,
    shine: number,
    gene: number,
  ): Row {
    return [
      x / size - 0.5,
      1 - y / size,
      z / size,
      kind,
      dx / size,
      -dy / size,
      dz / size,
      t,
      (color[0] * shine) / 255,
      (color[1] * shine) / 255,
      (color[2] * shine) / 255,
      gene,
    ]
  }
  // Continuous stems occupy one or two strips. The second strip adds a
  // crossed face to the main axes, including the long trunks of the ferns.
  function spine(points: Node[], tint: RGB, crossed = true) {
    const gene = random()
    for (let plane = 0; plane < (crossed ? 2 : 1); plane++) {
      for (let offset = 0; offset < points.length - 1; offset += tillerIntervals) {
        for (let l = 0; l < knots; l++) {
          const k = Math.min(offset + l, points.length - 1)
          const [x, y, z, w, light] = points[k]
          const a = points[Math.max(k - 1, 0)],
            b = points[Math.min(k + 1, points.length - 1)]
          const dx = b[0] - a[0],
            dy = b[1] - a[1]
          const scale = plane ? 0 : w / Math.max(0.00001, Math.hypot(dx, dy))
          rows.push(
            row(
              x,
              y,
              z,
              -dy * scale,
              dx * scale,
              plane ? w : 0,
              8,
              k / (points.length - 1),
              tint,
              light,
              gene,
            ),
          )
        }
      }
    }
  }
  // Each lamina closes to one coordinate at each end. Four independent
  // leaves fit a strip, with zero-area triangles between adjacent leaves.
  function leaf(
    x: number,
    y: number,
    z: number,
    angle: number,
    len: number,
    width: number,
    bend: number,
    color: RGB,
    shine: number,
    pinna = false,
  ) {
    const gene = random()
    const ca = Math.cos(angle),
      sa = Math.sin(angle)
    const forward = depth(1.18) * len
    const roll = 0.87 * depth(2)
    for (let k = 0; k < spacing; k++) {
      const t = k / (spacing - 1)
      const along = t * len
      const across = bend * t * t * (3 - 2 * t)
      const open =
        k === 1 || k === 2 ? (pinna ? width + 0.64 * len : width * (k === 1 ? 1.64 : 1.39)) : 0
      const side = open * Math.cos(roll + 0.21 * t)
      const rise = t * (1 - t) * len * (0.24 + 0.31 * gene)
      tips.push(
        row(
          x + sa * along + ca * across,
          y - ca * along + sa * across,
          z + forward * t + rise,
          ca * side,
          sa * side,
          open * Math.sin(roll + 0.21 * t),
          pinna ? 10 : 9,
          t,
          color,
          shine,
          gene,
        ),
      )
    }
  }
  function floret(a: Node, x: number, y: number, width: number, shine: number) {
    const z = a[2] + depth(28)
    const gene = random()
    // Two crossing ribs leave the umbel's centre. The outer two knots
    // carry the pollen, the first two form its narrow stalk.
    for (const plane of [0, 1]) {
      for (const t of [0, 0.87, 1, 1.1]) {
        const s = t === 1 ? width * 2 : t === 0.87 ? 1.2 : 0
        const base = t < 0.99
        tips.push(
          row(
            a[0] + (x - a[0]) * t,
            a[1] + (y - a[1]) * t,
            a[2] + (z - a[2]) * t,
            plane ? 0 : s,
            0,
            plane ? s : 0,
            11,
            t,
            base ? [150, 144, 51] : [239, 190, 61],
            shine,
            gene,
          ),
        )
      }
    }
  }
  function finish() {
    if (rows.length % knots || tips.length % spacing || knots % spacing)
      throw Error('Incompatible strip layout')
    const count = rows.length + tips.length
    if (count > sprayRows || count === 0 || (perClump - apron) * knots !== sprayRows)
      throw Error('Invalid herbarium geometry')
    let at = 12 * begin
    for (const group of [rows, tips])
      for (const entry of group) {
        patterns.set(entry, at)
        at += 12
      }
    // Padding must stay at the final point. Returning an offscreen vertex
    // midway down a strip could draw a triangle across the entire image.
    for (let i = count; i % knots; i++) {
      patterns.set(tips.at(-1)!, at)
      at += 12
    }
  }
  return { depth, spine, leaf, floret, finish }
}
