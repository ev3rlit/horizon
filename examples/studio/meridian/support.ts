import type { V } from './world'
type Rod = (a: V, b: V, r: number, m: number) => void
type Plate = (x: number, y: number, z: number, w: number, h: number, d: number, m: number) => void

// Six paths up a receiver. Work on a meridian of the unpitched pedestal.
// world.ts then fits the shell, the attachments and their normals to one
// bearing plane. A hanger also fixes each run to the tapered wall.
export function supportAccess(vertices: number[], station: V, rise: number, rod: Rod, box: Plate) {
  const [x, z, k] = station
  const near = z < 1700
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI * i) / 3 + 0.16
    const c = Math.cos(a),
      s = Math.sin(a)
    const point = (u: number, y: number, offset: number): V => {
      const r = 31.17 - y / 6 + offset
      return [x + k * (c * r + s * u), y * rise * k, z + k * (s * r - c * u)]
    }
    const tube = (start: V, end: V, radius: number, material: number) =>
      rod(start, end, k * radius, material)
    function plate(
      u: number,
      y: number,
      v: number,
      width: number,
      height: number,
      depth: number,
      m: number,
    ) {
      const start = vertices.length
      box(0, 0, 0, k * width, k * height, k * depth, m)
      const center = point(u, y, v)
      for (let j = start; j < vertices.length; j += 7) {
        for (let t = 0; t <= 3; t += 3) {
          const dx = vertices[j + t],
            dz = vertices[j + t + 2]
          vertices[j + t] = (t ? 0 : center[0]) + s * dx + c * dz
          vertices[j + t + 1] += t ? 0 : center[1]
          vertices[j + t + 2] = (t ? 0 : center[2]) - c * dx + s * dz
        }
      }
    }
    for (const u of [-0.744, 0.744]) {
      tube(point(u, 0, 0.51), point(u, 60, 0.51), 0.122, 19)
      if (!near) continue
      tube(point(u, 0, 1.32), point(u, 59, 1.32), 0.045, 3)
      for (let j = 0; j < 20; j++) {
        const y = 1.62 + j * 2.96
        tube(point(u, y, -0.11), point(u, y, 1.34), 0.055, 19)
        tube(point(u, y - 0.105, 0.51), point(u, y + 0.105, 0.51), 0.154, 2)
      }
    }
    if (!near) continue
    const steps = Math.ceil((59 * rise) / 0.31)
    for (let j = 0; j < steps; j++) {
      const y = (59 * j) / steps
      tube(point(-0.738, y, 0.518), point(0.738, y, 0.518), 0.053, j % 12 === 0 ? 4 : 3)
    }
    // Repeaters are serviced from a narrow landing below the outer bearing.
    plate(0, 58.8, 1.14, 3.23, 0.197, 2.44, 19)
    plate(0, 58.9, 2.33, 3.27, 0.19, 0.068, 1)
    for (const side of [-1, 1]) {
      tube(point(side * 1.47, 55.3, 0), point(side * 1.47, 58.72, 2.31), 0.109, 19)
      for (const v of [0.38, 2.33])
        tube(point(side * 1.51, 58.8, v), point(side * 1.51, 60.46, v + 0.27), 0.063, 2)
      for (const h of [59.6, 60.46]) {
        const shift = (h - 58.8) / 6
        tube(point(side * 1.51, h, shift + 0.38), point(side * 1.51, h, shift + 2.33), 0.049, 3)
        tube(point(side * 0.79, h, shift + 2.33), point(side * 1.51, h, shift + 2.33), 0.049, 4)
      }
    }
    if (i % 2 !== 0) continue
    // Weatherproof junction board with folded edges, clamps and a return
    // loop. Kept above the salt deposits on the lee side of a ladder rail.
    plate(2.62, 5.63, 0.18, 1.24, 1.67, 0.81, 19)
    plate(2.62, 5.63, 0.601, 1.119, 1.56, 0.067, 1)
    plate(2.62, 6.19, 0.642, 0.637, 0.284, 0.022, 4)
    plate(2.62, 6.88, 0.435, 1.41, 0.071, 0.883, 16)
    for (let j = 0; j < 6; j++) plate(2.62, 5.87 - 0.133 * j, 0.663, 0.736, 0.046, 0.068, 2)
    for (let j = 0; j < 2; j++) {
      const row = 1.84 + j * 0.318
      const loop = (t: number) =>
        point(
          2.38 + 0.43 * j - 1.1 * t,
          4.78 - 1.48 * Math.sin(t * 3.14) + t * 0.26,
          0.29 + 0.06 * Math.sin(t * 3.14),
        )
      for (let q = 0; q < 10; q++) tube(loop(q / 10), loop((q + 1) / 10), 0.046, 2)
      tube(loop(1), point(row, 7.42, 0.26), 0.058, 19)
      tube(point(row, 7.41, 0.26), point(row, 39 - j * 5.32, 0.18), 0.071, 19)
      for (let q = 0; q < 10 - j * 2; q++) {
        const h = 7.39 + 3.093 * q
        tube(point(row, h, -0.09), point(row, h, 0.26), 0.091, 3)
      }
    }
  }
}

// Ten folded load-bearing plates. A small flat on each corner avoids a
// mathematically sharp edge. Use this same section for sand and collision.
export const folds = 10
export const foldAngle = -2.276
const span = (Math.PI * 2) / folds
const bevel = 0.011
export function footingScale(angle: number) {
  const relative = angle - foldAngle
  const corner = relative - Math.round(relative / span) * span
  const distance = Math.abs(corner)
  const inset = Math.cos(span * 0.5)
  return distance < bevel
    ? (inset * Math.cos(bevel)) / (Math.cos(bevel - span * 0.5) * Math.cos(corner))
    : inset / Math.cos(distance - span * 0.5)
}
export function foldedWall(
  profile: number[][],
  material: number,
  quad: (a: V, b: V, c: V, d: V, n: V, m: number) => void,
) {
  const pos = (angle: number, r: number, h: number): V => {
    const d = r * footingScale(angle)
    return [64 + Math.sin(angle) * d, h, 94 + Math.cos(angle) * d]
  }
  for (let unit = 0; unit < folds; unit++) {
    const angle = foldAngle + unit * span
    // More than one quad across each plate so that the inclined bearing
    // plane and the lower plinth stay tangent through the full circumference.
    const slices = 15
    for (let j = -1; j < slices; j++) {
      const point = (k: number) => angle + (k < 0 ? -bevel : bevel + ((span - 2 * bevel) * k) / slices)
      const a = point(j),
        b = point(j + 1)
      const mid = j < 0 ? angle : angle + span / 2
      for (let r = 1; r < profile.length; r++) {
        const [r0, h0] = profile[r - 1],
          [r1, h1] = profile[r]
        const ny = (r0 - r1) * footingScale(mid)
        const len = Math.hypot(h1 - h0, ny)
        const n: V = [((h1 - h0) * Math.sin(mid)) / len, ny / len, ((h1 - h0) * Math.cos(mid)) / len]
        quad(pos(b, r0, h0), pos(a, r0, h0), pos(a, r1, h1), pos(b, r1, h1), n, material)
      }
    }
  }
}
