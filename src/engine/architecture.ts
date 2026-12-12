import { objectId, type Feature, type Vec3 } from './world.js'
import { mix, rad } from './time.js'
import { hash } from './terrain.js'

type Finish = 'alloy' | 'trim' | 'signal'
// Each rectangular section stores its center and three orthogonal full extents.
export type Section = {
  id: string
  generator: string
  center: Vec3
  x: Vec3
  y: Vec3
  z: Vec3
  finish: Finish
}
const mul = (v: Vec3, a: number): Vec3 => [v[0] * a, v[1] * a, v[2] * a]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const up: Vec3 = [0, 1, 0]
function basis(out: Section[], origin: Vec3, x: Vec3, y: Vec3, z: Vec3) {
  return (
    dx: number,
    dy: number,
    dz: number,
    w: number,
    h: number,
    d: number,
    finish: Finish = 'alloy',
  ) => {
    if (out.length >= 60000)
      throw new Error('architecture.features · 건축 부재 수가 60,000개를 초과했습니다.')
    const center = add(add(origin, mul(x, dx)), add(mul(y, dy), mul(z, dz)))
    out.push({ id: '', generator: '', center, x: mul(x, w), y: mul(y, h), z: mul(z, d), finish })
  }
}
function point(path: Vec3[], u: number): Vec3 {
  const s = u * (path.length - 1),
    i = Math.min(path.length - 2, Math.floor(s)),
    t = s - i
  const [a, b, c, d] = [-1, 0, 1, 2].map((n) => path[Math.max(0, Math.min(path.length - 1, i + n))])
  return b.map(
    (v, k) =>
      mix(v, c[k], t * t * (3 - 2 * t)) + 0.5 * t * (1 - t) * ((1 - t) * (c[k] - a[k]) - t * (d[k] - v)),
  ) as Vec3
}

// Keep placement identity separate from the order in a render batch.
function* placements(features: Feature[], seed: number) {
  for (const [index, f] of features.entries()) {
    const generator = objectId(f, index)
    if (f.kind === 'spire' && f.repeat) {
      const { count, heading, spacing, variation } = f.repeat
      const direction: Vec3 = [Math.sin(rad(heading)), 0, -Math.cos(rad(heading))]
      for (let i = 0; i < count; i++) {
        const base = add(f.base, mul(direction, i * spacing))
        const height = f.height * (1 - variation * hash(i, 873, seed))
        yield { generator, placement: i, f: { ...f, base, height } }
      }
    } else yield { generator, placement: 0, f }
  }
}
export function generate(features: Feature[], seed: number) {
  const out: Section[] = []
  for (const { f, generator, placement } of placements(features, seed)) {
    const first = out.length
    if (f.kind === 'viaduct') {
      const w = f.width
      for (let i = 0; i < f.spans; i++) {
        const a = point(f.path, i / f.spans),
          b = point(f.path, (i + 1) / f.spans)
        const delta = add(b, mul(a, -1)),
          l = Math.hypot(...delta)
        if (l < 0.01)
          throw new Error(
            'architecture.features.' +
              generator +
              '.path · 고가교 구간 ' +
              i +
              '의 길이가 1cm 미만입니다.',
          )
        const angle = Math.atan2(delta[0], delta[2])
        const x: Vec3 = [Math.cos(angle), 0, -Math.sin(angle)],
          z: Vec3 = [Math.sin(angle), 0, Math.cos(angle)]
        const pier = basis(out, a, x, up, z)
        for (const side of [-1, 1]) {
          const p = w * 0.32 * side
          pier(p, -1600, 0, w * 0.26, 3200, w * 0.58)
          pier(p, -w * 0.47, 0, w * 0.41, w * 0.68, w * 0.75, 'trim')
          if (i % 3 === 0) {
            pier(p, f.pylon * 0.43, 0, w * 0.19, f.pylon, w * 0.39)
            pier(p, f.pylon * 0.83, 0, w * 0.13, f.pylon * 0.41, w * 0.24, 'trim')
            pier(p, f.pylon * 1.04, 0, w * 0.085, 1, w * 0.08, 'signal')
            pier(p + 0.082 * w * side, f.pylon * 0.45, 0, w * 0.047, f.pylon * 1.01, w * 0.18, 'trim')
            pier(p, f.pylon * 0.52, w * 0.2, w * 0.026, f.pylon * 0.76, w * 0.048, 'trim')
            pier(p, f.pylon * 0.65, w * 0.228, w * 0.01, f.pylon * 0.32, w * 0.009, 'signal')
            for (const offset of [0.22, 0.72, 0.87]) {
              pier(p, f.pylon * offset, 0, w * 0.237, 1.6, w * 0.427, 'trim')
            }
            pier(p - w * 0.063 * side, f.pylon * 0.97, w * 0.025, w * 0.012, f.pylon * 0.31, w * 0.012)
          } else {
            pier(p * 1.48, w * 0.19, 0, w * 0.093, w * 0.25, w * 0.21)
            pier(p * 1.48, w * 0.32, 0, w * 0.046, 1, w * 0.12, 'signal')
          }
        }
        const slope = Math.atan2(delta[1], Math.hypot(delta[0], delta[2]))
        const deck = basis(
          out,
          mul(add(a, b), 0.5),
          x,
          add(mul(up, Math.cos(slope)), mul(z, -Math.sin(slope))),
          add(mul(z, Math.cos(slope)), mul(up, Math.sin(slope))),
        )
        deck(0, 0, 0, w, 0.27 * w, l * 1.025)
        deck(0, -w * 0.19, 0, w * 0.69, w * 0.13, l * 1.02, 'trim')
        for (const side of [-1, 1]) {
          deck(w * 0.49 * side, w * 0.13, 0, w * 0.1, w * 0.1, l * 1.04, 'trim')
          deck(w * 0.505 * side, 0, 0, w * 0.016, w * 0.024, l * 0.98, 'signal')
          deck(w * 0.31 * side, w * 0.14, 0, w * 0.014, w * 0.012, l * 0.97, 'signal')
          deck(w * 0.19 * side, w * 0.14, 0, w * 0.09, w * 0.019, l * 1.02, 'trim')
          deck(w * 0.514 * side, -0.094 * w, 0, w * 0.078, w * 0.062, l * 1.03, 'trim')
          for (let k = 0; k < 4; k++) {
            const z = (k - 1.5) * l * 0.25
            deck(w * 0.52 * side, w * 0.172, z, w * 0.087, w * 0.094, l * 0.176)
            deck(w * 0.54 * side, w * 0.218, z, w * 0.024, w * 0.019, l * 0.071, 'trim')
          }
        }
      }
    } else if (f.kind === 'halo') {
      const a = rad(f.yaw),
        b = rad(f.tilt),
        w = f.width
      const right: Vec3 = [Math.cos(a), 0, -Math.sin(a)]
      const top: Vec3 = [Math.sin(a) * Math.sin(b), Math.cos(b), Math.cos(a) * Math.sin(b)]
      const face: Vec3 = [Math.sin(a) * Math.cos(b), -Math.sin(b), Math.cos(a) * Math.cos(b)]
      const length = 2 * f.radius * Math.tan(Math.PI / f.segments)
      for (let i = 0; i < f.segments; i++) {
        const t = (2 * Math.PI * i) / f.segments
        const r = add(mul(right, Math.sin(t)), mul(top, Math.cos(t)))
        const tangent = add(mul(right, Math.cos(t)), mul(top, -Math.sin(t)))
        const box = basis(out, add(f.center, mul(r, f.radius)), tangent, r, face)
        box(0, 0, 0, length * 1.02, w * 0.72, w * 0.82)
        box(0, 0.27 * w, 0.04 * w, length * 0.96, w * 0.36, w * 0.94, 'trim')
        box(0, -0.37 * w, 0.02 * w, length * 0.99, w * 0.085, w * 0.96, 'trim')
        box(0, -0.255 * w, w * 0.42, length * 0.94, w * 0.018, w * 0.03, 'signal')
        box(0, -0.72 * w, 0, length * 0.98, w * 0.048, w * 0.23, 'trim')
        box(0, 0.69 * w, -0.15 * w, length * 1.12, w * 0.044, w * 0.19)
        if (i % 6 < 4) box(0, 0.58 * w, -0.15 * w, length * 1.09, w * 0.05, w * 0.13, 'trim')
        if (i % 6 === 0) {
          box(0, 0.43 * w, -0.15 * w, length * 0.36, w * 0.57, w * 0.34)
          box(0, 0.61 * w, 0.078 * w, length * 0.11, w * 0.4, w * 0.13, 'trim')
          box(0, 0.85 * w, 0.07 * w, length * 0.052, w * 0.25, w * 0.067)
        }
        if (i % 4 === 0) box(0, -0.11 * w, 0, length * 0.16, w * 1.32, w * 1.09)
        for (let k = 0; k < 4; k++) {
          const scale = hash(i, k, seed)
          box(
            (k - 1.5) * length * 0.245,
            w * 0.02,
            w * 0.42,
            length * 0.21,
            w * (0.09 + 0.3 * scale),
            w * 0.13,
            scale > 0.6 ? 'trim' : 'alloy',
          )
        }
      }
    } else {
      const a = rad(f.yaw),
        w = f.width,
        h = f.height
      const box = basis(out, f.base, [Math.cos(a), 0, -Math.sin(a)], up, [Math.sin(a), 0, Math.cos(a)])
      box(0, 0.46 * h, 0, w, h * 1.08, w * 0.62)
      box(0, 0.47 * h, 0, w * 1.09, h * 0.86, w * 0.46, 'trim')
      box(w * 0.24, h * 0.93, 0, w * 0.53, h * 0.23, w * 0.54, 'trim')
      box(-0.22 * w, h * 0.55, 0.32 * w, 0.014 * w, h * 0.86, w * 0.025, 'signal')
      for (let k = 0; k < 14; k++) {
        const q = hash(k, h, seed),
          x = (k - 6.5) * w * 0.071
        const depth = w * (0.02 + 0.058 * q),
          height = h * (0.46 + q * 0.55)
        if (k !== 3) box(x, height * 0.51, w * 0.306, 0.059 * w, height, depth, k % 3 ? 'alloy' : 'trim')
        if (k % 3 === 1) {
          box(x, h * 0.966, 0, w * 0.032, h * (0.115 + q * 0.15), w * 0.044)
          box(x, h * (0.997 + q * 0.11), 0, w * 0.006, h * 0.176, w * 0.008, 'trim')
        }
      }
      for (const side of [-1, 1]) {
        for (let k = 0; k < 6; k++) {
          const height = h * (0.47 + 0.48 * hash(k + 3, h, seed))
          box(
            side * w * 0.56,
            height * 0.5,
            (k - 2.5) * w * 0.084,
            w * 0.074,
            height,
            w * 0.068,
            k % 2 ? 'trim' : 'alloy',
          )
        }
      }
      for (let j = 0; j < 12; j++) {
        box(0, h * (0.1 + j * 0.069), 0, w * 1.23, h * 0.005, w * 0.74, 'trim')
        if (j % 4 === 0)
          box(w * 0.618, h * (0.1 + j * 0.069), 0, 0.02 * w, h * 0.004, w * 0.47, 'signal')
      }
    }
    for (let i = first; i < out.length; i++) {
      out[i].generator = generator
      out[i].id = generator + '/' + placement + '/' + (i - first)
    }
  }
  return out
}

// Upper bound used only for scheduling. Include the additional pier details
// on every third bridge span and the maximum joint density of a halo.
export function sectionBudget(features: Feature[]) {
  return features.reduce((n, f) => {
    if (f.kind === 'spire') return n + 54 * (f.repeat?.count ?? 1)
    if (f.kind === 'viaduct') return n + 36 * f.spans + 16 * Math.ceil(f.spans / 3)
    return n + 15 * f.segments
  }, 0)
}
