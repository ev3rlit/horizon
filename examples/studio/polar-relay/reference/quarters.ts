import { add, length, sub, type Vec } from '../../../../packages/reference/src/math'
import { along, Mesh, up, wall } from './mesh'
import { aerial, cable, dish, mast, rail } from './structures'

const warm: Vec = [4.8, 2.3, 0.72]

function roof(m: Mesh) {
  m.group = 'rooftop'
  rail(m, [-16.7, 11.55, 15.55], [-10.7, 11.75, 15.55], 5, 0.46, 0.032)
  rail(m, [-10.7, 11.75, 15.55], [-7.5, 11.96, 19.25], 5, 0.46, 0.032)
  rail(m, [-7.5, 11.96, 19.25], [-7.5, 11.96, 34], 9, 0.45, 0.034)
  m.box([-15.93, 11.58, 16.32], [2.1, 0.83, 1.18], 'patch')
  m.box([-13.16, 11.91, 16.65], [1.51, 0.86, 1.53], 'steel')
  for (const x of [-15.46, -13.2]) {
    m.beam([x, 11.38, 16.24], [x, x === -15.46 ? 12.82 : 13.4, 16.24], 0.12, 'iron')
    m.box([x, 12.21, 16], [0.37, 0.46, 0.37], 'steel')
  }
  dish(m, [-15.315, 12.89, 15.88], [0.72, 0.33, -0.55], 0.47, 'roof-west')
  dish(m, [-13.19, 13.52, 16], [0.02, 0.17, -1], 0.45, 'roof-east')
  for (const [x, z, h] of [
    [-18.9, 16.2, 1.93],
    [-18.49, 16, 5.63],
    [-14.42, 15.93, 5.83],
    [-13.74, 16.19, 6.12],
    [-12.92, 15.96, 3.47],
    [-12.42, 15.98, 3.88],
    [-9.66, 19.85, 2.94],
    [-8.7, 19.15, 2.48],
    [-7.91, 20.68, 9.68],
    [-7.55, 22.75, 2.8],
    [-7.6, 26.52, 2.35],
    [-7.53, 28.02, 2.89],
    [-7.52, 34.56, 3.41],
    [-7.9, 35.06, 4.09],
    [-7.61, 37.7, 3.61],
    [-7.51, 49.11, 3.94],
  ]) {
    aerial(m, [x, 11.49, z], h + 0.13, 0.065)
  }
  mast(m, [-14.92, 11.35, 16.5], 4.75, 0.29, 0.17, 5, 0.027)
  mast(m, [-7.97, 11.73, 20.22], 6.3, 0.38, 0.22, 5, 0.043)
  m.beam([-14.38, 11.49, 15.96], [-14.38, 16.36, 15.96], 0.035, 'iron')
  m.beam([-13.89, 13.61, 15.99], [-13.89, 17.22, 15.99], 0.12, 'steel')
  for (const x of [-19.29, -18.4, -17.99, -17.82, -14.15, -13.94, -12.87]) {
    m.box([x, 11.28, 15.61], [0.24, 0.71, 0.45], 'steel')
    m.disc([x, 11.53, 15.61], up, 0.091, 0.29, 'iron')
  }
  cable(m, [-18.42, 12.7, 16.04], [-17.8, 11.84, 15.53], 0.31, 0.019)
  cable(m, [-14.82, 15.53, 15.97], [-13.89, 15.94, 15.95], 0.18, 0.021)
  cable(m, [-13.19, 13.52, 16], [-12.87, 11.64, 15.61], 0.37, 0.051)
  m.beam([-7.95, 17.59, 20.22], [-7.95, 21.26, 20.22], 0.044, 'iron')
  for (const [x, y, z] of [
    [-14.58, 15.2, 16.1],
    [-12.7, 14.4, 16],
    [-7.68, 13.44, 27.12],
  ]) {
    for (let j = 0; j < 2; j++)
      m.beam([x - 0.46, y + j * 0.2, z], [x + 0.46, y + j * 0.2, z], 0.031, 'iron')
    for (let j = -2; j <= 2; j++)
      m.beam([x + j * 0.22, y - 0.12, z], [x + j * 0.22, y + 0.3, z], 0.026, 'steel')
  }
  // Exhaust ducts on vibration isolators.
  for (let j = 0; j < 3; j++) {
    const p: Vec = [-10.77 + j * 0.54, 13.32 - j * 0.247, 17.43 + j * 0.52]
    const q = add(p, [0.96 - j * 0.092, -0.068, 0.54]),
      axis = sub(q, p)
    m.disc(p, axis, 0.18, length(axis), 'steel', 'duct')
    m.disc(p, [-1, 0.08, -0.75], 0.209, 0.12, 'iron', 'duct')
    m.disc(p, [-1, 0.08, -0.75], 0.143, 0.154, 'rubber', 'duct')
    m.beam(q, [q[0], 11.73, q[2]], 0.314, 'iron')
    m.disc(q, [0, 1, 0], 0.21, 0.098, 'steel')
    m.box([q[0], 11.99, q[2]], [0.64, 0.24, 0.41], 'patch')
    m.beam(along(p, up, 0.16), along(q, up, 0.16), 0.082, 'frost')
    m.beam([p[0], 11.67, p[2]], along(p, up, -0.09), 0.103, 'steel')
    m.beam(along(p, up, -0.28), along(q, up, -0.28), 0.089, 'steel')
  }
  cable(m, [-14.98, 15.87, 16.45], [-14.02, 15.62, 16], 0.19, 0.016)
  cable(m, [-18.55, 12.48, 16.1], [-15.39, 12.17, 15.86], 0.34, 0.029)
  for (const z of [24.8, 26.9, 33.81, 40.9, 46.7]) {
    m.box([-8.13, 12.13, z], [1.4, 0.62, 1], 'steel')
    m.disc([-8, 12.3, z], up, 0.27, 0.78, 'iron', 'vent')
  }
}

function front(m: Mesh) {
  m.group = 'fittings'
  const f = wall(m, [-21, 0, 15.3], [-10.6, 0, 15.3])
  const { panel, point, window, lamp } = f
  for (const h of [2.04, 6.69, 6.99]) panel(5.2, h, 10.39, 0.05, 'steel', 0.064)
  for (const [s, h, w, d] of [
    [3.23, 4.6, 1.85, 1.83],
    [3.47, 8.9, 1.27, 2.08],
    [6.71, 8.47, 1.31, 1.27],
    [5.68, 4.74, 1.22, 2.95],
    [8.62, 7.98, 1.72, 1.39],
    [9.68, 9.44, 1, 3.15],
    [2.34, 1.23, 1.27, 1.08],
    [5.6, 1.09, 1.14, 1.66],
    [7.12, 4.74, 1.5, 2.91],
  ]) {
    panel(s, h, w, d, 'patch', 0.037)
    panel(s, h, w - 0.05, d - 0.048, 'enamel', 0.049)
    for (const k of [-1, 1]) panel(s - w * 0.37, h + d * 0.4 * k, 0.108, 0.034, 'steel', 0.07)
  }
  lamp(4.72, 10.38, 0.2, 0.12, [10, 3.6, 1.38], 'port-marker')
  window(6.29, 10.11, 1.12, 0.64)
  lamp(6.41, 10.02, 0.96, 0.32, warm, 'control-window')
  panel(6.53, 10.11, 0.091, 0.6, 'iron', 0.3)
  for (const side of [-1, 1]) {
    m.beam(
      point(6.4 + side * 0.59, 9.81, 0.307),
      point(6.4 + side * 0.366, 10.43, 0.307),
      0.114,
      'steel',
    )
  }
  lamp(4.48, 0.46, 0.54, 0.27, warm, 'lower-window')
  window(4.42, 0.46, 0.72, 0.44)
  for (const [s, h, w, d] of [
    [7.86, 10.39, 0.28, 0.44],
    [7.86, 8.29, 0.52, 0.47],
    [4.04, 3.02, 0.71, 0.39],
    [8.93, 3.68, 0.97, 1.17],
    [10.03, 0.57, 0.5, 0.49],
    [3.83, 8, 0.42, 0.86],
  ])
    window(s, h, w, d)
  for (const [s, h, w] of [
    [4.63, 9.95, 0.98],
    [5.67, 7.44, 0.62],
    [7.74, 3.5, 0.81],
    [8.11, 6.72, 0.41],
    [10.12, 4.21, 0.35],
  ]) {
    panel(s, h, w, 0.18, 'zinc', 0.14)
    for (let i = 0; i < 3; i++) panel(s, h - 0.06 + i * 0.049, w - 0.095, 0.024, 'iron', 0.16)
  }
  f.exchanger(6.98, 8.26, 1.14, 26)
  f.exchanger(6.66, 7.31, 1.36, 222)
  f.exchanger(4.95, 2.86, 1.1, 147)
  m.part('Winch', point(6.77, 2.75, 0.62), f.n, [0.81, 0.96, 1])
  m.box(point(6.82, 2.15, 0.53), [3, 0.15, 1.19], 'steel')
  m.box(point(6.76, 2.23, 0.53), [2.9, 0.045, 1.17], 'frost')
  for (const s of [5.56, 5.97, 7.11]) {
    m.beam(point(s, 2.11, 0.91), point(s, 0.51, 0.14), 0.074, 'iron')
    m.beam(point(s, 3.31, 0.48), point(s, 2.18, 0.48), 0.089, 'steel')
  }
  cable(m, point(6.09, 2.97, 0.87), point(8.76, 3.88, 0.14), 0.79, 0.019)
  cable(m, point(5.41, 2.11, 0.67), point(4.8, 0.91, 0.12), 0.23, 0.031)
  cable(m, point(8.66, 6.63, 0.07), point(9.72, 3.86, 0.18), 0.93, 0.024)
  for (const s of [5.44, 5.77]) m.beam(point(s, 2.86, 0.19), point(s, 7.16, 0.19), 0.053, 'iron')
  for (let j = 0; j < 16; j++)
    m.beam(point(5.43, 3.05 + j * 0.25, 0.19), point(5.78, 3.05 + j * 0.25, 0.19), 0.032, 'steel')
  for (const [s, h, w, d] of [
    [5.5, 1.02, 1.17, 1.31],
    [6.43, 0.54, 1.19, 0.77],
    [8.47, 0.47, 0.92, 0.88],
    [9.94, 1.22, 1.27, 1.38],
    [2.02, 6.42, 2.32, 0.23],
    [4.26, 6.11, 0.63, 0.7],
    [3.05, 10.1, 1.55, 0.47],
  ]) {
    panel(s, h, w, d, 'steel', 0.11)
    panel(s, h, w - 0.078, d - 0.081, 'enamel', 0.134)
    panel(s - w * 0.35, h + d * 0.26, w * 0.12, 0.038, 'iron', 0.152)
  }
  for (const s of [5.13, 6.18, 9.74]) {
    m.beam(point(s, 0.19, 0.19), point(s, 2.03, 0.18), 0.075, 'steel')
    m.beam(point(s, 2.03, 0.18), point(s + 0.56, 2.34, 0.18), 0.073, 'iron')
  }
  // Covered fuse cabinet, inspection slots and a pair of pipe elbows.
  panel(8.92, 3.74, 1.14, 1.45, 'steel', 0.24)
  panel(8.92, 3.74, 0.956, 1.25, 'zinc', 0.28)
  panel(8.98, 3.68, 0.729, 1.11, 'glass', 0.29)
  panel(8.92, 4.49, 1.2, 0.066, 'frost', 0.33)
  for (const h of [3.38, 3.94]) panel(8.49, h, 0.138, 0.078, 'iron', 0.34)
  for (const [s, h] of [
    [7.29, 5.69],
    [7.44, 5.84],
  ]) {
    const bend = point(s, h + 0.13, 0.192),
      joint = point(s + 0.14, h, 0.192)
    m.beam(bend, point(s, 7.04, 0.192), 0.044, 'iron')
    m.beam(bend, joint, 0.044, 'iron')
    m.beam(joint, point(s + 0.74, h, 0.192), 0.052, 'steel')
  }
  // External power conduits and hazard stripes.
  for (const s of [9.37, 9.94]) {
    m.beam(point(s, 6.73, 0.14), point(s, 5.49, 0.16), 0.043, 'iron')
    m.beam(point(s, 5.49, 0.16), point(9.7, 4.06, 0.17), 0.043, 'iron')
  }
  for (let j = 0; j < 7; j++) panel(8.88 + 0.2 * j, 6.78, 0.17, 0.24, j % 2 ? 'iron' : 'ochre', 0.103)
}

function service(m: Mesh) {
  m.group = 'service'
  const c = wall(m, [-10.6, 0, 15.3], [-7.35, 0, 19.25])
  const f = wall(m, [-7.35, 0, 19.25], [-7.35, 0, 66])
  m.part('Hatch', c.point(0.54, 3.34, 0.12), c.n, [0.97, 1, 0.828], 'hatch')
  m.part('Hatch', c.point(4.41, 0.93, 0.1), c.n, [0.73, 0.85, 0.83])
  c.window(2.73, 3.71, 1.39, 1.1)
  c.panel(2.79, 3.32, 0.69, 0.17, 'patch', 0.17)
  m.beam(c.point(2.48, 3.4, 0.18), c.point(2.72, 3.99, 0.22), 0.061, 'zinc')
  m.beam(c.point(2.72, 3.99, 0.22), c.point(2.94, 3.44, 0.16), 0.067, 'steel')
  m.beam(c.point(2.76, 3.76, 0.21), c.point(3.09, 3.46, 0.17), 0.047, 'frost')
  c.panel(2.87, 1.91, 0.7, 0.14, 'iron', 0.13)
  c.panel(2.87, 1.91, 0.59, 0.084, 'zinc', 0.15)
  c.panel(0.41, 3.69, 0.034, 0.75, 'ochre', 0.39)
  c.window(4.34, 4.51, 0.33, 0.88)
  c.window(2.78, 0.9, 1.17, 0.84)
  c.window(4.35, 10.15, 0.72, 1.65)
  c.window(2.7, 8.72, 0.16, 0.48)
  c.window(2.7, 10.78, 0.38, 0.57)
  c.panel(4.36, 3.49, 0.71, 0.58, 'steel', 0.089)
  c.panel(4.36, 3.49, 0.62, 0.46, 'enamel', 0.109)
  for (let j = 0; j < 8; j++) {
    const s = 3.65 + j * 0.132
    m.beam(c.point(s, 2.48, 0.111), c.point(s + 0.116, 2.83, 0.113), 0.088, j % 2 ? 'zinc' : 'ochre')
  }
  for (const w of [c, f]) {
    for (const y of [2, 2.14, 6.66, 6.8, 11.71]) w.panel(w.span / 2, y, w.span, 0.039, 'steel', 0.077)
    for (let s = 0.18; s < w.span; s += 2.81) {
      w.panel(s, 9.29, 0.023, 4.73, 'patch', 0.049)
      w.panel(s, 4.36, 0.022, 4.38, 'patch', 0.047)
      w.panel(s, 6.78, 0.16, 0.18, 'steel', 0.118)
    }
  }
  for (const z of [1.12, 4.44, 12.83, 16.28, 28.82]) {
    cable(m, f.point(z, 4.43, 0.36), f.point(z + 3.3, 4.69, 0.3), 0.34, 0.032)
    cable(m, f.point(z, 3.82, 0.46), f.point(z + 0.93, 0.28, 0.64), 0.46, 0.039)
  }
  for (const z of [1.14, 4.78, 7.8, 11.39, 16.7, 21.3, 27, 33.8, 39.88]) {
    f.window(z, 9.08, 1.16, 1.34)
    f.window(z + 1.29, 4.96, 0.79, 1.13)
    f.panel(z, 7.1, 0.88, 0.16, 'steel', 0.12)
    f.panel(z - 0.46, 4.78, 0.19, 2.35, 'patch', 0.145)
    if (z > 5) m.part('Hatch', f.point(z + 1.52, 1.22, 0.1), f.n)
    for (let j = 0; j < 3; j++) f.panel(z + j * 0.234, 5.97, 0.14, 0.26, j % 2 ? 'iron' : 'zinc', 0.11)
  }
  // Fit between conduit drops and the return bridge, separately from the window bays.
  for (const [s, h, wear] of [
    [3.64, 3.39, 130],
    [7.39, 3.39, 42],
    [11.39, 3.26, 235],
    [17.19, 3.46, 63],
    [21.3, 3.26, 180],
    [26.74, 3.26, 93],
    [33.8, 3.26, 211],
    [39.42, 3.26, 112],
  ])
    f.exchanger(s, h, 1.78, wear)
  for (const z of [0.31, 5.19, 5.48, 8.29, 14.52, 23, 31.51, 40.32]) {
    m.beam(f.point(z, 0, 0.14), f.point(z, 11.65, 0.14), 0.083, 'zinc')
    for (let j = 1; j < 8; j++) f.panel(z, j * 1.52, 0.24, 0.086, 'steel', 0.21)
  }
  for (const s of [0.02, 0.32, 3.96, 4.21]) {
    m.beam(c.point(s, 7.11, 0.064), c.point(s, 11.42, 0.064), 0.021, 'steel')
    m.beam(c.point(s, 7.11, 0.064), c.point(s + 0.22, 6.76, 0.065), 0.021, 'iron')
  }
  for (const z of [3.09, 6.26, 11.01, 17.06, 24.38, 28.47]) {
    f.panel(z, 1.26, 1.7, 2.32, 'patch', 0.17)
    f.panel(z, 1.26, 1.51, 2.15, 'steel', 0.21)
    for (let j = 0; j < 6; j++) f.panel(z, 1.24 + j * 0.126, 1.31, 0.045, 'iron', 0.23)
    m.beam(f.point(z - 0.99, 0.06, 0.53), f.point(z - 0.99, 2.13, 0.17), 0.081, 'iron')
    m.beam(f.point(z - 1.02, 0.18, 0.5), f.point(z + 1.11, 0.18, 0.5), 0.073, 'steel')
    m.beam(f.point(z - 1.02, 0.65, 0.47), f.point(z + 1.11, 0.65, 0.47), 0.056, 'steel')
  }
  // The lamp heads turn toward passing personnel, independent of the wall.
  for (const [d, h, tag] of [
    [20.58, 5.49, 'work-lamp'],
    [21.53, 1.23, 'gate-lamp'],
    [45.82, 5.66, 'far-lamp'],
  ] as const) {
    m.box([-7.1, h + 0.19, d], [0.55, 0.1, 0.35], 'iron')
    m.box([-6.9, h + 0.235, d], [0.57, 0.074, 0.46], 'frost')
    // A reflector sends part of the output back onto the cladding.
    m.lamp([-6.96, h - 0.071, d], [0, 0, -0.22], [0, 0.195, 0], [66, 34, 13])
    m.lamp(
      [-6.88, h, d],
      [0.42, 0, 0.16],
      [0, 0.35, 0],
      tag === 'gate-lamp' ? [56, 26, 9] : [89, 52, 23],
      tag,
    )
  }
  for (const z of [5.05, 10.74, 14.06, 18.6, 25.03, 28.07, 35.1, 41.2]) {
    f.lamp(z, 1.73, 0.31, 0.42, [21, 9, 3])
    f.lamp(z + 0.92, 4.93, 0.68, 0.25, warm)
  }
  for (const [s, h] of [
    [2.03, 3.01],
    [4.3, 5.58],
    [9.17, 3.64],
    [12.42, 5.6],
  ]) {
    f.panel(s, h, 0.94, 0.41, 'iron', 0.17)
    f.panel(s, h, 0.86, 0.33, 'zinc', 0.21)
    for (let j = 0; j < 4; j++) f.panel(s, h - 0.1 + j * 0.063, 0.72, 0.025, 'steel', 0.235)
  }
  for (let j = 0; j < 3; j++) {
    const s = 2.2 + 0.19 * j
    const a = f.point(s, 1.22, 0.36),
      b = f.point(s + 0.41, 0.23, 0.86)
    m.beam(a, b, 0.062, 'iron')
    m.beam(b, add(b, [1.12, -0.18, 0.14 + j * 0.07]), 0.064, 'iron')
  }
  // Downlights under the outriggers send a continuous strip of light across
  // the snow. Their back plates shield the upper storey.
  for (const z of [22.95, 26.1, 29.45, 33.36, 37.93]) {
    m.box([-6.52, 2.26, z], [1.72, 0.089, 0.88], 'steel')
    m.beam([-7.31, 2.87, z], [-5.97, 2.3, z], 0.052, 'iron')
    m.lamp([-5.91, 2.2, z], [-0.42, 0, 0], [0, 0, 0.79], [89, 42, 17])
  }
  m.part('Winch', [-6.47, 0.37, 23.17], [1, 0, -0.48], [0.78, 0.86, 0.81])
  m.box([-6.63, 0.36, 24.15], [0.71, 0.72, 1.26], 'patch')
}

export function quarters(m: Mesh) {
  m.group = 'quarters'
  const edge: Vec[] = [
    [-21, 10.83, 15.3],
    [-10.6, 11.72, 15.3],
    [-7.35, 11.95, 19.25],
    [-7.35, 12.26, 66],
    [-21, 10.83, 66],
  ]
  const bottom = ([x, , d]: Vec): Vec => [x, -4, d]
  for (let i = 0; i < edge.length; i++) {
    const a = edge[i],
      b = edge[(i + 1) % edge.length]
    m.quad(a, b, bottom(b), bottom(a), 'enamel')
  }
  m.quad(edge[0], edge[1], edge[2], [-21, 10.83, 19.25], 'patch')
  m.quad([-21, 10.83, 19.25], edge[2], edge[3], edge[4], 'patch')
  front(m)
  service(m)
  roof(m)
}
