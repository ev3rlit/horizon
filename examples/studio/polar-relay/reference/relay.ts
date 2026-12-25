import { add, scale, sub, unit, type Vec } from '../../../../packages/reference/src/math'
import { along, lerp, Mesh, wall } from './mesh'
import { aerial, beacon, cable, dish, mast, rail } from './structures'

const windowLight: Vec = [9.8, 6.7, 2.56]

function centre(m: Mesh) {
  m.part('Shelter', [8.36, 2.44, 56], [0, 0, -1], [0.92, 1, 1], 'centre-module')
  m.group = 'centre'
  const face = wall(m, [0, 0, 52], [16.53, 0, 52])
  face.lamp(4.1, 2.62, 0.37, 1.53, [23, 14, 4], 'centre-door', 0.53)
  face.lamp(7.43, 7.31, 0.23, 0.27, windowLight)
  face.lamp(5.95, 7.95, 0.25, 0.22, windowLight)
  face.lamp(10.31, 5.32, 0.65, 0.32, windowLight)
  for (const x of [1.9, 3.07, 10.97, 13.66]) {
    m.box([x, 8.96, 54.2], [1.12, 0.93, 1.61], 'steel')
    aerial(m, [x, 9.38, 54], 1.41 + x * 0.18, 0.089)
  }
  rail(m, [1.78, 8.56, 52.3], [14.78, 8.56, 52.3], 10, 0.72, 0.054)
  m.box([9.38, -4.01, 56], [14.02, 1.17, 8.13], 'steel')
  mast(m, [12.4, -19, 55], 14.55, 4.22, 8.3, 5, 0.31)
  for (const x of [9.8, 11.56, 13.21]) face.lamp(x, -7.15, 0.29, 0.48, [6.4, 1.5, 0.65])
  // Service passage at the end of the walk. See through the railings
  // between the gate, the near block and the dish supports.
  m.box([-2.51, 0.19, 49.1], [5.6, 0.35, 5.34], 'patch')
  m.box([-5.59, 1.72, 49.26], [2.78, 3.56, 4.97], 'steel')
  m.box([-4.87, 3.49, 49.32], [3.87, 0.4, 4.84], 'zinc')
  m.box([-0.23, 1.18, 49.08], [1.39, 2.31, 2.6], 'patch')
  rail(m, [-6.66, 3.7, 47.03], [-3.13, 3.7, 47.03], 4, 0.8, 0.057)
  rail(m, [-4.43, 0.32, 46.81], [0.48, 0.32, 46.81], 6, 0.84, 0.066)
  aerial(m, [-3.92, 3.52, 48.5], 1.11, 0.09)
  beacon(m, [-3.54, 3.93, 48.62], 0.21)
  beacon(m, [-3.25, 3.63, 48.2], 0.15)
  beacon(m, [-0.29, 1.59, 47.25], 0.27)
  m.lamp([-0.77, 5.14, 51], [0.36, 0, 0], [0, 0.21, 0], windowLight)
  m.lamp([-2.62, 1.66, 45.1], [0.21, 0, 0], [0, 0.22, 0], windowLight)
  m.group = 'centre-tower'
  mast(m, [5.5, 8.45, 55.4], 23.76, 4.78, 1.49, 7, 0.12)
  mast(m, [5.5, 32.21, 55.4], 25.35, 1.49, 0.69, 10, 0.089)
  m.beam([5.79, 32, 55.11], [5.79, 61.85, 55.11], 0.062, 'iron')
  beacon(m, [5.32, 49.53, 54.91], 0.54, 'centre-beacon')
  beacon(m, [5.88, 55.27, 55], 0.32)
  for (const [p, n, r, tag] of [
    [[8.24, 41.3, 55], [0.46, -0.4, -0.84], 2.5, 'dish-high'],
    [[10.2, 29.81, 55], [0.57, -0.13, -0.78], 3.45, 'dish-east'],
    [[2.98, 33.1, 55], [-0.64, -0.12, -0.76], 1.77, 'dish-west'],
    [[6.63, 26.45, 54], [0.28, 0.22, -1], 1.22, 'small-dish'],
    [[6.15, 10.28, 53.51], [-0.37, 0.18, -1], 1.66, 'small-dish'],
    [[3.64, 42.14, 55.2], [-0.7, 0.43, -0.4], 1.13, 'small-dish'],
    [[2.16, 32.6, 55.75], [0.38, 0.16, -0.96], 1.12, 'small-dish'],
    [[7.73, 15.31, 54], [0.67, 0.12, -0.44], 0.94, 'small-dish'],
  ] as const) {
    const socket = along(p, unit(n), -r * 0.36)
    m.beam([5.5, p[1] - 1.05, 55.4], socket, 0.24, 'iron')
    m.beam([5.5, p[1] + 0.25, 55.4], socket, 0.21, 'steel')
    dish(m, p, n, r, tag)
  }
  for (const x of [4.76, 5.24, 5.67, 6.1]) {
    const end: Vec = [x, 39, 55.02]
    cable(m, [x + 0.9, 8.43, 54.12], end, 2.14, 0.045)
    cable(m, [x, 29, 55.34], [5.81, 51.04, 55.1], 1.97, 0.031)
  }
  for (const y of [11.23, 16.06, 22.36, 28.9, 31.07, 35.07, 42.18]) {
    m.box([5.47, y, 55.13], [1.33, 0.18, 1.87], 'steel')
    m.box([5.08, y + 0.38, 54.45], [0.67, 0.68, 0.49], 'zinc')
  }
  for (const [x, z] of [
    [1.8, 54],
    [8.64, 55.4],
    [9.36, 53.2],
  ]) {
    m.beam([5.52, 37, 55.3], [x, 8.54, z], 0.038, 'iron')
  }
  mast(m, [10.81, 8.42, 54.9], 5.28, 1.31, 0.79, 3, 0.11)
  beacon(m, [10.86, 13.63, 54.48], 0.47, 'centre-repeater')
  aerial(m, [12.93, 8.3, 54.2], 7.39, 0.15)
}

function easternStation(m: Mesh) {
  const centre: Vec = [46.48, 2.71, 55]
  const normal = unit([-0.56, 0, -0.83])
  const edge = scale([-normal[2], 0, normal[0]], 8.87)
  const origin = along([centre[0], 0, centre[2]], normal, 4)
  const f = wall(m, sub(origin, edge), add(origin, edge))
  m.part('Shelter', centre, normal, [0.986, 1, 0.98], 'east-module')
  m.group = 'east'
  f.lamp(14.16, 0.22, 0.52, 0.68, [29, 15, 3.82], 'east-window', 0.46)
  f.lamp(13.25, 7.16, 0.25, 0.18, windowLight)
  f.lamp(13.54, 6.46, 0.19, 0.18, windowLight)
  f.lamp(16.21, 4.77, 0.23, 0.28, windowLight)
  for (const s of [1.07, 2.61, 5.46, 7.91, 10.41, 13.03, 16.61]) {
    const p = f.point(s, 8.62, -1.1)
    m.box(p, [0.69, 0.76, 0.87], 'zinc')
    aerial(m, p, 3.3 + 3.18 * Math.sin(2 * s) ** 2, 0.16)
  }
  rail(m, f.point(1.01, 8.71, -0.4), f.point(16.75, 8.71, -0.4), 13, 0.69, 0.071)
  f.window(8.64, 3.2, 2.16, 1.05)
  f.window(2.91, 5.3, 0.49, 1.35)
  for (const [s, wear] of [
    [1.36, 149],
    [6.44, 44],
    [14.88, 235],
  ])
    f.exchanger(s, 1.53, 1.8, wear)
  m.group = 'east-tower'
  mast(m, [43.7, 8.57, 55], 26.44, 2.28, 0.58, 10, 0.127)
  m.beam([43.45, 8.39, 54.33], [43.45, 32.99, 54.33], 0.19, 'iron')
  beacon(m, [43.69, 35.39, 55], 0.59, 'east-beacon')
  beacon(m, [44.14, 31.94, 54.56], 0.38)
  beacon(m, [44.04, 26.04, 54.23], 0.19)
  mast(m, [46.16, 8.13, 55.1], 8.35, 1.89, 1.03, 4, 0.17)
  beacon(m, [46.08, 16.77, 55], 0.58, 'east-repeater')
  for (const x of [44.8, 46.21]) {
    m.beam([x, 13.12, 55], [x, 19.89, 55], 0.094, 'iron')
    beacon(m, [x, 19.95, 55], 0.25)
  }
  dish(m, [42.02, 32.68, 55.32], [-0.96, 0.11, -0.18], 1.11)
  m.beam([42.21, 32.18, 55.65], [43.8, 29.69, 55.2], 0.18, 'iron')
  for (const s of [1.21, 7.76, 11.27, 15.74, 16.81])
    aerial(m, f.point(s, 8.68, -0.31), s === 16.81 ? 8.04 : 7.13, 0.127)

  // The support flares into the snow, below the eye line.
  m.group = 'east-foundation'
  mast(m, [46.65, -22.51, 55], 19.11, 6.64, 6.15, 5, 0.37, 'iron')
  for (const x of [43.86, 46.33, 48.65]) {
    m.beam([x, -4.22, 52.21], [x, -22.55, 52.11], 0.28, 'steel')
    m.beam([x, -4.24, 52.21], [x + 2.51, -3.07, 51.98], 0.28, 'steel')
  }
  m.box([46.42, -3.78, 54.76], [11.6, 1.02, 6.3], 'steel')
  m.box([46.4, -13.18, 54.25], [3.11, 17.95, 2.28], 'steel')
  m.box([47.12, -22.86, 55.08], [8.74, 4.51, 7.02], 'steel')
  m.box([52.32, -25.5, 53.82], [6.35, 4.9, 5.43], 'iron')
  m.box([56.82, -27.72, 54.4], [3.6, 4.31, 4.38], 'steel')
  for (const y of [-5.3, -12.7, -18.5]) {
    m.box([46.65, y, 55], [6.97, 0.27, 6.97], 'steel')
    rail(m, [43.17, y + 0.13, 51.51], [50.13, y + 0.13, 51.51], 5, 0.8, 0.096)
  }
}

function bridge(m: Mesh) {
  m.group = 'bridge'
  const a: Vec = [12, 2.17, 47.8],
    b: Vec = [40.61, 2.19, 46.8]
  const wallStart: Vec = [12, 0, 47.8],
    wallEnd: Vec = [40.61, 0, 46.8]
  const f = wall(m, wallStart, wallEnd)
  for (const rear of [0, 2.91]) {
    const p = (u: number, v: number) => add(lerp(a, b, u), [0, v, rear])
    m.beam(p(0, 0), p(1, 0), 0.196, 'patch')
    m.beam(p(0, -1.73), p(1, -1.73), 0.16, 'steel')
    m.beam(p(0, -3.94), p(1, -5.28), 0.16, 'steel')
    for (let i = 0; i < 17; i++) {
      m.beam(p(i / 17, 0), p(i / 17, -1.73), 0.109, 'steel')
      m.beam(p(i / 17, -1.73), p((i + 1) / 17, 0), 0.1, 'iron')
      m.beam(p(i / 17, 0), p((i + 1) / 17, -1.73), 0.083, 'steel')
    }
  }
  const corners: Vec[] = [
    [12, -1.91, 47.8],
    [40.61, -3.32, 46.8],
    [40.61, 0.38, 46.8],
    [12, 0.38, 47.8],
  ]
  m.prism(corners, [0, 0, 3.01], 'patch')
  m.box([39.78, -0.47, 48.92], [4.28, 5.06, 4.4], 'patch')
  m.group = 'link'
  m.box([-1.35, 4.87, 51.32], [2.74, 0.49, 0.9], 'steel')
  m.box([-0.49, 3.69, 51.31], [0.63, 2.21, 0.74], 'zinc')
  f.panel(19.18, -0.99, 4.5, 1.18, 'iron', 0.16)
  for (let i = 0; i < 5; i++) f.lamp(17.49 + i * 0.63, -0.91, 0.36, 0.5, windowLight, 'bridge-window')
  f.lamp(25.03, 0.17, 0.98, 0.19, windowLight, 'bridge-marker')
  f.lamp(22.18, 0.48, 0.36, 0.24, windowLight)
  for (const d of [3.61, 7.5, 12.39, 16.2, 21.08, 25.31]) {
    f.panel(d, -1.94, 0.166, 1.22, 'steel', 0.09)
    m.beam(f.point(d, -1.79), f.point(d + 0.58, -2.6), 0.128, 'iron')
  }
  for (const z of [47.43, 48.1]) {
    cable(m, [16, -2.04, z], [24, -2.63, z], 0.33, 0.116)
    cable(m, [24, -2.55, z], [36, -3.04, z], 0.26, 0.103)
  }
  m.box([15.19, -1.09, 50.3], [4.78, 3.2, 5.1], 'steel')
}

export function relays(m: Mesh) {
  centre(m)
  easternStation(m)
  bridge(m)
}
