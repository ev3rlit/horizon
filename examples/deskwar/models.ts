/** Original stationery meshes. Local +X points toward the target, Y is up. @module */
import {
  between,
  box,
  cylinder,
  cone,
  disc,
  model,
  paint,
  rotate,
  scale,
  sphere,
  translate as at,
  type ModelPart,
  type XYZ,
} from 'everlight-engine/modeling'
import type { Kind } from './arsenal'
import { pads, props, spill } from './board'

const pi = Math.PI
const row = (n: number, fn: (i: number) => ModelPart) =>
  at(0, 0, 0, ...Array.from({ length: n }, (_, i) => fn(i)))
const pair = (fn: (s: number) => ModelPart) => at(0, 0, 0, fn(-1), fn(1))
const slab = (x: number, y: number, z: number, w: number, h: number, d: number) =>
  at(x, y, z, box([w, h, d]))
const drum = (r: number, h: number, n = 32) => cylinder({ radius: r, height: h, segments: n })
const ring = (radius: number, innerRadius: number) =>
  rotate(-pi / 2, 0, 0, disc({ radius, innerRadius, segments: 48 }))
const pill = (x: number, y: number, z: number, w: number, h: number, d: number, r: number) =>
  at(
    x,
    y,
    z,
    box([w - 2 * r, h, d]),
    box([w, h, d - 2 * r]),
    pair((i) => pair((j) => at(i * (w / 2 - r), 0, j * (d / 2 - r), drum(r, h, 12)))),
  )
function wire(radius: number, ...points: XYZ[]) {
  return at(
    0,
    0,
    0,
    points.slice(1).map((p, i) => between(points[i], p, cylinder({ radius, segments: 10 }))),
  )
}
function curve(n: number, point: (t: number) => XYZ) {
  return Array.from({ length: n + 1 }, (_, i) => point(i / n))
}
const loop = (x: number, y: number, z: number, a: number, b: number, r: number) =>
  wire(r, ...curve(32, (t) => [x + a * Math.cos(2 * pi * t), y, z + b * Math.sin(2 * pi * t)]))
const rod = (x: number, l: number, r: number, sides = 16) =>
  at(x, 0.135, 0, rotate(0, 0, -pi / 2, drum(r, l, sides)))
const ink = '#222a33',
  ivory = '#faf5dc'
export const models: Record<Kind, Partial<Record<'team' | 'steel' | 'paper' | 'rubber', ModelPart>>> = {
  Stapler: {
    rubber: pill(0, 0.065, 0, 2.08, 0.12, 0.73, 0.14),
    steel: [
      pill(0, 0.163, 0, 2.02, 0.09, 0.7, 0.12),
      slab(0.63, 0.23, 0, 0.44, 0.052, 0.49),
      slab(-0.76, 0.38, 0, 0.36, 0.48, 0.55),
      rotate(0, 0, 0.135, slab(0, 0.446, 0, 1.91, 0.21, 0.49)),
      at(-0.74, 0.49, 0, rotate(pi / 2, 0, 0, drum(0.115, 0.76))),
    ],
    team: rotate(
      0,
      0,
      0.135,
      pill(0.03, 0.686, 0, 2.09, 0.29, 0.68, 0.17),
      at(0.09, 0.825, 0, scale(0.91, 0.075, 0.32, sphere())),
    ),
    paper: rotate(
      0,
      0,
      0.135,
      pair((s) => slab(-0.28, 0.72, 0.342 * s, 0.46, 0.055, 0.01)),
    ),
  },
  Eraser: {
    rubber: paint('#f4d9b4', pill(0, 0.225, 0, 1.79, 0.44, 0.85, 0.14)),
    team: slab(-0.075, 0.237, 0, 1.04, 0.472, 0.884),
    paper: [
      slab(-0.41, 0.477, 0, 0.1, 0.012, 0.89),
      slab(0.31, 0.477, 0, 0.05, 0.012, 0.89),
      row(3, (i) => at(-0.18 + 0.132 * i, 0.48, 0, rotate(0, -0.36, 0, box([0.075, 0.012, 0.39])))),
    ],
  },
  Pencil: {
    team: [rod(-0.105, 2.08, 0.144, 6), slab(-0.16, 0.262, 0, 1.32, 0.012, 0.055)],
    paper: [
      paint(
        '#edbe7f',
        between([0.93, 0.135, 0], [1.36, 0.135, 0], cone({ radius: 0.145, segments: 6 })),
      ),
      paint(ink, between([1.226, 0.135, 0], [1.42, 0.135, 0], cone({ radius: 0.055 }))),
    ],
    steel: [rod(-1.065, 0.32, 0.15), row(3, (i) => rod(-1.18 + 0.1 * i, 0.028, 0.16))],
    rubber: paint('#f39480', rod(-1.29, 0.21, 0.141)),
  },
  Binder: {
    team: [
      pair((s) => at(0.02, 0.398, s * 0.281, rotate(s * 0.57, 0, 0, box([1.075, 0.81, 0.072])))),
      slab(0, 0.725, 0, 1.07, 0.065, 0.19),
      pair((s) => at(0, 0.081, s * 0.51, rotate(0, 0, pi / 2, drum(0.08, 1.13)))),
    ],
    steel: pair((s) =>
      wire(
        0.037,
        [-0.52, 0.09, s * 0.515],
        [-0.54, 0.16, s * 0.56],
        [-0.24, 0.68, s * 0.43],
        ...curve(14, (t) => [-0.31 * Math.cos(pi * t), 1.12 + 0.28 * Math.sin(pi * t), s * 0.505]),
        [0.24, 0.68, s * 0.43],
        [0.54, 0.16, s * 0.56],
        [0.52, 0.09, s * 0.515],
      ),
    ),
  },
  Scissors: {
    steel: [
      pair((s) =>
        at(
          0,
          0.1 + s * 0.035,
          0,
          rotate(
            0,
            s * 0.215,
            0,
            slab(0.19, 0, 0, 1.56, 0.067, 0.183),
            at(1.09, 0, 0, scale(0.36, 0.034, 0.091, sphere())),
          ),
        ),
      ),
      at(0, 0.18, 0, drum(0.13, 0.064)),
    ],
    team: pair((s) => [
      loop(-0.84, 0.112, s * 0.334, 0.43, 0.258, 0.092),
      wire(0.083, [-0.23, 0.11, s * 0.05], [-0.58, 0.11, s * 0.209], [-0.74, 0.11, s * 0.12]),
    ]),
    rubber: slab(0, 0.216, 0, 0.135, 0.014, 0.033),
  },
  Clip: {
    team: wire(
      0.049,
      [0.36, 0.054, 0.245],
      ...curve(16, (t) => [-0.389 - 0.245 * Math.sin(t * pi), 0.054, 0.245 * Math.cos(t * pi)]),
      ...curve(16, (t) => [0.41 + 0.19 * Math.sin(t * pi), 0.059, -0.055 - 0.19 * Math.cos(t * pi)]),
      ...curve(14, (t) => [-0.29 - 0.125 * Math.sin(t * pi), 0.065, 0.01 + 0.125 * Math.cos(t * pi)]),
      [0.235, 0.072, -0.115],
    ),
    steel: wire(0.052, [0.065, 0.054, 0.245], [0.33, 0.054, 0.245]),
  },
  HQ: {
    team: [
      pill(0, 0.12, 0, 2.68, 0.23, 2.44, 0.13),
      slab(0, 0.966, 0, 2.42, 0.09, 2.09),
      slab(-0.73, 1.04, -0.98, 0.78, 0.1, 0.39),
      slab(0.76, 0.59, 0, 0.31, 0.98, 2.13),
      slab(-0.45, 1.91, -0.78, 1.08, 0.6, 0.046),
    ],
    paper: [
      row(7, (i) =>
        at(
          0,
          0.28 + i * 0.097,
          0,
          rotate(
            0,
            0.025 * Math.sin(i * 22),
            0,
            paint(i % 2 ? '#fffbea' : '#e2cfac', box([2.365, 0.097, 2.035])),
          ),
        ),
      ),
      slab(-0.28, 1.026, 0.17, 1.06, 0.03, 0.65),
      paint(
        ink,
        row(3, (i) => slab(-0.28, 1.047, 0.03 + 0.137 * i, 0.72, 0.015, 0.045)),
      ),
      slab(-0.45, 1.91, -0.78, 0.125, 0.39, 0.069),
      slab(-0.45, 1.91, -0.78, 0.39, 0.125, 0.07),
    ],
    steel: [at(-1, 1.17, -0.78, drum(0.047, 2.3)), at(-1, 2.32, -0.78, sphere({ radius: 0.085 }))],
  },
}
const { keyboard: k, notebook: n, ruler: r, cup: c, notes: p } = props
const keyboard = at(
  k.x,
  0,
  k.z,
  paint('#343d48', pill(0, 0.18, 0, k.w, 0.35, k.d, 0.32)),
  row(5, (j) =>
    row(15, (i) =>
      at(
        (i - 7) * 0.826,
        0.465,
        (j - 2) * 0.82,
        paint(
          j === 4 && i === 14 ? '#f9ab45' : j === 0 ? '#87949a' : '#eee8da',
          pill(0, 0, 0, 0.749, 0.293, 0.737, 0.09),
        ),
        paint('#8c908c', slab(-0.16, 0.15, -0.165, 0.124, 0.014, 0.041)),
      ),
    ),
  ),
)
const notebook = at(
  n.x,
  0,
  n.z,
  paint('#29484a', pill(0, 0.1, 0, n.w, 0.2, n.d, 0.13)),
  paint(ivory, slab(0, 0.34, 0, n.w - 0.16, 0.32, n.d - 0.13)),
  paint(
    '#9dbcc8',
    row(13, (i) => slab(0.14, 0.504, -1.88 + 0.3 * i, 7.4, 0.006, 0.02)),
  ),
  paint('#e07b6c', slab(-2.76, 0.51, 0, 0.029, 0.006, 4.39)),
  paint(
    '#373c42',
    row(11, (i) =>
      at(-3.85, 0.41, -1.94 + i * 0.39, rotate(pi / 2, 0, 0, loop(0, 0, 0, 0.29, 0.28, 0.043))),
    ),
  ),
)
const ruler = at(
  r.x,
  0,
  r.z,
  paint('#f7cc78', slab(0, 0.065, 0, r.w, 0.13, r.d)),
  paint(
    '#543c2a',
    row(69, (i) =>
      at(
        -3.4 + i * 0.1,
        0.134,
        0.49,
        slab(0, 0, i % 5 ? -0.083 : -0.17, 0.022, 0.007, i % 5 ? 0.16 : 0.34),
      ),
    ),
  ),
)
const cup = at(
  c.x,
  0,
  c.z,
  at(0, 1.19, 0, cylinder({ radius: 1.02, topRadius: 1.29, height: 2.38, segments: 64 })),
  at(0, 2.393, 0, ring(1.29, 1.164)),
  at(0, 2.39, 0, loop(0, 0, 0, 1.23, 1.23, 0.061)),
  wire(
    0.155,
    ...curve(22, (t) => [-1.08 - 0.79 * Math.sin(pi * t), 1.18 + 0.799 * Math.cos(pi * t), 0]),
  ),
)
const coffee = at(
  c.x,
  2.385,
  c.z,
  paint('#381a0e', drum(1.17, 0.012, 64)),
  paint('#aa6530', at(0, 0.008, 0, ring(1.16, 1.11))),
)
const notes = at(
  p.x,
  0,
  p.z,
  paint('#ffdc56', slab(0, 0.24, 0, p.w, 0.48, p.d)),
  paint('#fff087', rotate(0, 0.09, 0, slab(0, 0.495, 0, p.w, 0.027, p.d))),
  paint(
    '#375271',
    rotate(0, 0.09, 0, wire(0.025, [-0.5, 0.52, 0], [-0.16, 0.52, 0.34], [0.55, 0.52, -0.47])),
  ),
)
const supplies = pads.map(({ x, z }) =>
  at(
    x,
    0,
    z,
    paint('#ffbd27', ring(1.16, 1.09)),
    row(3, (i) =>
      at(
        0,
        0.041 + 0.073 * i,
        0,
        rotate(0, i * 0.32, 0, paint(i === 2 ? '#ffe787' : '#ffbc35', box([1.44, 0.072, 1.13]))),
      ),
    ),
    paint('#7e4621', slab(0, 0.236, 0, 0.67, 0.02, 0.128), slab(0, 0.236, 0, 0.128, 0.02, 0.67)),
  ),
)
export const scenery = {
  stationery: model(keyboard, notebook, ruler, notes, supplies),
  ceramic: model(cup, coffee),
  puddle: model(
    at(
      spill.x,
      0.012,
      spill.z,
      scale(1.38, 1, 1.05, ring(1, 0)),
      at(0.98, 0, 0.67, ring(0.37, 0)),
      at(1.46, 0, 0.4, ring(0.115, 0)),
    ),
  ),
  oak: model(slab(0, -0.46, 0, 50, 0.92, 35)),
}
