import { rng } from '../kit'
import type { Mesh, Vec3 } from '../spec'
import { field, land, rgb, type Route } from './land'

const { sin, cos, abs, PI, hypot } = Math
const tau = 2 * PI
const neutral: Vec3 = [1, 1, 1]
const tone = (v: Vec3, m: number): Vec3 => [v[0] * m, v[1] * m, v[2] * m]

/** Group small, static landscape details by material instead of submitting
 * thousands of independent draw instances. Positions are in metres. */
export function sculpt(id: string) {
  const points: number[] = [],
    directions: number[] = [],
    rgba: number[] = [],
    st: number[] = [],
    faces: number[] = []
  const tri = (a: Vec3, b: Vec3, c: Vec3, tint: Vec3 = neutral, twoSided = false) => {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2]
    const vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2]
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx
    const len = hypot(x, y, z)
    if (len < 1e-9) return
    const n = points.length / 3
    for (const p of [a, b, c]) {
      points.push(...p)
      directions.push(x / len, y / len, z / len)
      const vertical = abs(y) < 0.68 * len
      st.push(vertical && abs(x) > abs(z) ? p[2] : p[0], vertical ? -p[1] : p[2])
      rgba.push(...tint, 1)
    }
    faces.push(n, n + 1, n + 2)
    if (twoSided) faces.push(n + 2, n + 1, n)
  }
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, tint?: Vec3, back = false) => {
    tri(a, b, c, tint, back)
    tri(c, d, a, tint, back)
  }
  const build = (): Mesh => ({
    id,
    positions: Float32Array.from(points),
    normals: Float32Array.from(directions),
    uvs: Float32Array.from(st),
    colors: Float32Array.from(rgba),
    indices: Uint32Array.from(faces),
  })
  return { tri, quad, build }
}

// Basalt with fractured planes, a sloping cap and dark horizontal seams.
// A shared ring profile makes fracture lines continue around the stone.
function fault(seed: number) {
  const random = rng(137 + seed * 947)
  const shape = sculpt('basalt.' + seed)
  const count = 11
  const bends = Array.from({ length: count }, (_, i) => {
    const a = (tau * (i + random() * 0.55)) / count
    const pp = (u: number) => Math.sign(u) * Math.pow(abs(u), 0.72)
    const r = 0.78 + random() * 0.34
    return [r * pp(cos(a)), r * pp(sin(a)), random() * 0.15 - 0.075]
  })
  const lean = random() * 0.63 - 0.315
  const ridge = random() * 0.19 - 0.093
  const bands = [
    [-0.5, 0.54],
    [-0.24, 0.98],
    [0.04, 1],
    [0.092, 0.944],
    [0.11, 0.98],
    [0.31, 0.839],
    [0.422, 0.54],
    [0.46, 0.19],
    [0.48, 0],
  ]
  let earlier: Vec3[] = []
  for (const [n, [h, w]] of bands.entries()) {
    const ring = bends.map(([x, z, offset]): Vec3 => [
      x * w * 0.51 * (0.95 + random() * 0.085) + lean * h,
      h + w * (offset + ridge * x + 0.04 * z),
      z * w * 0.49 * (0.91 + random() * 0.175),
    ])
    if (n)
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count
        const capped = n >= 6 && seed % 3 !== 0
        const m = n === 3 ? 0.19 : (n >= 6 ? 0.45 : 0.32) + random() * 0.21
        const c = rgb([0.56, 0.61, 0.67], [0.94, 0.92, 0.53], capped ? 0.43 : 0.02)
        shape.quad(earlier[i], ring[i], ring[j], earlier[j], tone(c, m))
      }
    earlier = ring
  }
  return shape.build()
}

function scree(route: Route) {
  const shape = sculpt('scree')
  const random = rng(9501)
  const { ground } = land(route)
  const ford = route === 'ford'
  const count = ford ? 4600 : 2300
  for (let i = 0; i < count; i++) {
    let x = (random() - 0.5) * (ford ? 49 : 21)
    const s = -5 + random() * (ford ? 135 : 30)
    if (i % 3 === 0) x *= 0.26
    const y = ground(x, s)
    if (y < -0.14) continue
    const breakup = field(x * 0.38, s * 0.34)
    if (breakup < 0.2 || (abs(x) < 2.3 && random() < 0.65)) continue
    const r = (0.027 + Math.pow(random(), 3) * 0.15) * (0.64 + breakup) * (abs(x) > 4 ? 1.38 : 0.82)
    const h = (random() * 0.72 + 0.18) * r
    const color = tone([0.69, 0.73, 0.76], 0.14 + random() * 0.54)
    const base: Vec3 = [x, y - r * 0.89, -s],
      cap: Vec3 = [x + r * 0.28, y + h, -s - r * 0.13]
    const pt = (a: number): Vec3 => [x + cos(a) * r, y + h * 0.22, -s + sin(a) * r * 0.73]
    const a = tau * random()
    for (let k = 0; k < 4; k++) {
      const u = pt(a + PI * 0.5 * k),
        v = pt(a + PI * 0.5 * (k + 1))
      shape.tri(u, cap, v, color)
      shape.tri(v, base, u, tone(color, 0.59))
    }
  }
  return shape.build()
}

function rushes(route: Route) {
  const shape = sculpt('rushes')
  const random = rng(3065)
  const { ground } = land(route)
  const ford = route === 'ford'
  for (let i = 0; i < (ford ? 530 : 260); i++) {
    const x = (random() > 0.5 ? -1 : 1) * (2.2 + random() * (ford ? 29 : 11))
    const s = -5 + random() * (ford ? 132 : 30)
    if (field(x * 0.13, s * 0.11) < 0.39 || ground(x, s) < 0.4) continue
    const color = rgb([0.28, 0.32, 0.13], [0.83, 0.68, 0.39], random())
    for (let j = 0; j < 22; j++) {
      const a = random() * tau,
        d = random() * 0.68
      const px = x + d * cos(a),
        pz = -s + d * sin(a),
        y = ground(px, -pz)
      const h = 0.072 + random() * 0.369,
        w = 0.007 + 0.012 * random()
      const left: Vec3 = [px - w * cos(a), y - 0.028, pz - w * sin(a)]
      const right: Vec3 = [px + w * cos(a), y - 0.028, pz + w * sin(a)]
      const top: Vec3 = [px + h * (0.25 + sin(a) * 0.67), y + h, pz - h * cos(a) * 0.58]
      shape.tri(left, right, top, tone(color, 0.38 + 0.59 * random()), true)
    }
  }
  return shape.build()
}

function spruce() {
  const shape = sculpt('spruce')
  const random = rng(245)
  for (let i = 0; i < 97; i++) {
    const a = i * 2.396
    const level = i / 99
    const y = 0.15 + 0.83 * level
    const r = (0.72 + 0.46 * random()) * (0.156 * Math.pow(1 - level, 0.69) + 0.002)
    const vert = (distance: number, width: number, h: number): Vec3 => [
      r * (distance * cos(a) - width * sin(a)),
      y + h * r,
      r * (distance * sin(a) + width * cos(a)),
    ]
    const color = rgb([0.27, 0.29, 0.24], [0.98, 1, 0.8], level * 0.52 + random() * 0.37)
    for (const side of [-1, 1]) {
      for (let j = 0; j < 4; j++) {
        const root = j * 0.22
        const start = vert(root, 0, -root * 0.31)
        const next = vert(root + 0.32, 0, 0.04 - root * 0.35)
        const tips = vert(root + 0.41, side * (0.45 - 0.38 * root), -0.28 - random() * 0.29)
        shape.tri(start, next, tips, color, true)
        shape.tri(next, vert(root + 0.49, side * 0.08, -0.08), tips, tone(color, 0.69), true)
      }
    }
  }
  return shape.build()
}

export function geology(route: Route) {
  return [
    ...Array.from({ length: 6 }, (_, i) => fault(i)),
    scree(route),
    rushes(route),
    ...(route === 'port' ? [spruce()] : []),
  ]
}
