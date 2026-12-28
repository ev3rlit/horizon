import { beam, mat, obj, rng, rot } from '../kit'
import type { Frame, Instance, Quaternion, Vec3 } from '../spec'

export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x))
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
export const sea = mat('sea', '#268890', 0.2, 0.25)
const palette = [
  sea,
  mat('plank', '#b97f4d'),
  mat('cedar', '#74432c'),
  mat('rust', '#b84324'),
  mat('bark', '#442c25'),
  mat('brass', '#d39a41', 0.28, 0.55),
  mat('cream', '#efe2b7'),
  mat('sand', '#c8ae7d'),
  mat('gold', '#ffb127'),
  mat('sage', '#7f984d'),
  mat('pine', '#14544b'),
  mat('forest', '#29765d'),
  mat('leaf', '#aec44b'),
  mat('lichen', '#57673e'),
  mat('stone', '#656366'),
  mat('chalk', '#b5b8b0'),
  mat('granite', '#434755'),
  mat('steel', '#4d6375', 0.28, 0.62),
  mat('foam', '#c0ece0', 0.36),
  mat('ice', '#ebf7ff'),
  mat('navy', '#19243c'),
  mat('mint', '#26c0a4'),
  mat('teal', '#138497'),
  mat('red', '#e44229'),
  mat('skin', '#cd8d65'),
  mat('glass', '#112333', 0.15, 0.48),
  mat('stop', '#ff5d36', 0.45, 0, [2000, 45, 10]),
  mat('go', '#4dffc9', 0.38, 0, [50, 1500, 780]),
  mat('wet', '#315f50', 0.18),
  mat('trail', '#364533', 0.32),
]

/** Meter-based pieces shared by the alpine settlement, its river and the causeway. */
export class Setpiece {
  readonly items: Instance[] = []
  box(
    surface: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rotation?: Quaternion,
  ) {
    this.put('box', surface, [x, y, z], [w, h, d], rotation)
  }
  put(mesh: string, surface: string, p: Vec3, size: Vec3 | number, rotation?: Quaternion) {
    this.items.push(obj('part' + this.items.length, mesh, surface, p, size, rotation))
  }
  line(surface: string, a: Vec3, b: Vec3, width: number) {
    this.items.push(beam('part' + this.items.length, surface, a, b, width))
  }
  scene(eye: Vec3, target: Vec3, metrics: Frame['metrics'], note: string, fov = 0.68): Frame {
    return { eye, target, fov, instances: this.items, surfaces: palette, metrics, note }
  }
  tree(x: number, y: number, z: number, h: number) {
    this.put('cylinder', 'bark', [x, y + h * 0.24, z], [h * 0.07, h * 0.5, h * 0.07])
    for (let i = 0; i < 3; i++)
      this.put(
        'cone',
        ['pine', 'forest', 'sage'][i],
        [x, y + h * (0.43 + 0.2 * i), z],
        [h * (0.6 - 0.11 * i), h * 0.47, h * (0.6 - 0.11 * i)],
      )
  }
  ridge(seed = 31, snow = false) {
    const r = rng(seed)
    for (let i = 0; i < 16; i++) {
      const h = 4 + r() * 8,
        x = i * 4 - 31,
        z = -14 - r() * 10
      this.put(
        'rock',
        i % 3 ? 'granite' : 'stone',
        [x, -0.6, z],
        [7 + r() * 6, h * 1.4, 9],
        rot(r(), r() * 0.25),
      )
      if (i % 3 === 0) this.put('rock', 'ice', [x, h * 0.44, z], [7, h * 0.49, 6], rot(r(), 0.15))
    }
    // A raised moraine anchors the tree line behind the water even at low tide.
    this.box('granite', 0, -1.6, -13, 70, 3.4, 13)
    for (let i = 0; i < 24; i++) {
      const x = (i - 12) * 1.16
      this.put(
        'rock',
        snow ? 'ice' : i % 4 ? 'stone' : 'lichen',
        [x, -0.12, -6.31 - r() * 0.42],
        [1.55 + r(), 0.58 + r() * 0.95, 1.71],
        rot(r()),
      )
    }
    if (!snow) for (let i = 0; i < 19; i++) this.tree(i * 1.25 - 11, 0.11, -7 - r() * 3, 1.5 + r() * 3.1)
  }
  water(t: number, half = 11, level = -0.32) {
    this.box('sea', 0, level - 0.22, 0, half * 2, 0.44, 34)
    const r = rng(131)
    for (let i = 0; i < 41; i++) {
      const z = ((r() * 20 + t * 0.48) % 20) - 10
      this.box(
        i % 4 ? 'teal' : 'foam',
        (r() * 2 - 1) * (half - 0.35),
        level + 0.01 + Math.sin(i + t * 2) * 0.014,
        z,
        0.12 + r() * 0.62,
        0.023,
        0.045,
        rot(0.16 * Math.sin(i)),
      )
    }
  }
  crate(x: number, y: number, z: number, s: number, side = 'plank') {
    this.box(side, x, y, z, s, s, s)
    for (const k of [-1, 1]) {
      this.box('cedar', x + k * 0.36 * s, y, z, 0.085 * s, 1.03 * s, 1.03 * s)
      this.box('bark', x, y + k * 0.43 * s, z, 1.02 * s, 0.07 * s, 1.015 * s)
    }
    this.line(
      'brass',
      [x - s * 0.34, y - s * 0.38, z + s * 0.514],
      [x + s * 0.34, y + s * 0.38, z + s * 0.514],
      s * 0.065,
    )
  }
  /** A small articulated crew member. The local forward axis is +X. */
  worker(x: number, y: number, z: number, jacket: string, step = 0, yaw = 0, s = 1) {
    const point = (a: number, b: number, c: number): Vec3 => [
      x + s * (a * Math.cos(yaw) + c * Math.sin(yaw)),
      y + s * b,
      z + s * (c * Math.cos(yaw) - a * Math.sin(yaw)),
    ]
    const suit = (
      shape: string,
      m: string,
      a: number,
      b: number,
      c: number,
      w: number,
      h: number,
      d: number,
    ) => this.put(shape, m, point(a, b, c), [w * s, h * s, d * s], rot(yaw))
    suit('box', 'navy', 0, 0.74, 0, 0.37, 0.21, 0.42)
    suit('box', jacket, 0, 1.0, 0, 0.38, 0.54, 0.49)
    suit('box', 'cream', 0, 1.08, 0, 0.39, 0.062, 0.5)
    suit('box', 'navy', -0.225, 1, 0, 0.15, 0.36, 0.39)
    suit('sphere', 'skin', 0.02, 1.406, 0, 0.37, 0.39, 0.36)
    suit('box', 'glass', 0.158, 1.425, 0, 0.135, 0.124, 0.337)
    suit('sphere', jacket, 0, 1.535, 0, 0.425, 0.25, 0.426)
    suit('cylinder', jacket, 0.035, 1.506, 0, 0.48, 0.036, 0.46)
    for (const k of [-1, 1]) {
      const lift = Math.max(0, -step * k) * 0.12
      const foot = point(0.19 * k * step, 0.09 + lift, 0.12 * k)
      const knee = point(0.09 + 0.12 * k * step, 0.42 + lift, 0.12 * k)
      this.line('navy', point(0, 0.74, 0.12 * k), knee, 0.157 * s)
      this.line('steel', knee, foot, 0.136 * s)
      suit('box', 'glass', 0.19 * k * step + 0.041, 0.07 + lift, 0.12 * k, 0.27, 0.14, 0.158)
      this.line(jacket, point(0, 1.195, 0.3 * k), point(-0.16 * k * step, 0.955, 0.31 * k), 0.132 * s)
      this.line(
        'navy',
        point(-0.16 * k * step, 0.955, 0.31 * k),
        point(0.12 - 0.16 * k * step, 0.772, 0.31 * k),
        0.115 * s,
      )
    }
  }
}
