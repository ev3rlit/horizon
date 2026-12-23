import * as T from 'three'
import { Facets, random, tau, type Point } from '../geometry'

export const timber = '#79402a',
  oak = '#aa6333',
  iron = '#484259',
  brass = '#e39e44'
export function mesh(f: Facets, shadow = true) {
  const g = new T.Mesh(f.build(), new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }))
  g.castShadow = shadow
  g.receiveShadow = true
  return g
}
export function log(f: Facets, x: number, y: number, z: number, length: number, r: number) {
  f.tube(timber, [x, y, z], r, r, length, 9, [0, 0, Math.PI / 2])
  for (const s of [-1, 1]) {
    f.tube('#eab06a', [x + s * length * 0.5, y, z], r * 0.82, r * 0.82, 0.012, 9, [0, 0, Math.PI / 2])
    f.tube('#bd763e', [x + s * (length * 0.5 + 0.009), y, z], r * 0.47, r * 0.47, 0.011, 9, [
      0,
      0,
      Math.PI / 2,
    ])
  }
}
export function barrel(f: Facets, x: number, z: number) {
  f.tube(oak, [x, 0.36, z], 0.33, 0.33, 0.72, 10)
  for (const h of [0.12, 0.57]) f.tube(iron, [x, h, z], 0.35, 0.35, 0.075, 10)
  f.tube('#e4a565', [x, 0.73, z], 0.29, 0.29, 0.02, 10)
}
function roof(f: Facets, y: number, dye: number, x = 0, z = 0, s = 1) {
  const palette = [
    ['#953434', '#ad3d2e', '#c85531', '#d85e33', '#e2763d'],
    ['#1e4c56', '#256072', '#29778a', '#388692', '#469996'],
    ['#473d68', '#54477e', '#6b5992', '#776499', '#876eab'],
  ][dye]
  const pitch = 0.83
  const rnd = random(18)
  for (const side of [-1, 1]) {
    const rot: Point = [0, 0, -side * pitch]
    f.box(timber, [x + side * 0.84 * s, y + 0.86 * s, z], [2.54 * s, 0.21 * s, 3.22 * s], rot)
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 9; j++) {
        const u = (0.17 + i * 0.28) * s
        f.box(
          palette[1 + Math.floor(rnd() * 4)],
          [x + side * u, y + (1.98 - i * 0.308 - 0.17) * s, z + (j - 4) * 0.364 * s],
          [0.52 * s, 0.13 * s, 0.354 * s],
          rot,
        )
      }
    for (const k of [-1, 1])
      f.box(
        palette[0],
        [x + side * 0.83 * s, y + 0.98 * s, z + k * 1.67 * s],
        [2.59 * s, 0.18 * s, 0.14 * s],
        rot,
      )
  }
  f.box(palette[4], [x, y + 2.03 * s, z], [0.24 * s, 0.25 * s, 3.6 * s])
}
function windowFrame(f: Facets, x: number, y: number, z: number) {
  f.box(timber, [x, y, z], [0.75, 0.83, 0.1])
  f.box('#ffb432', [x, y, z + 0.05], [0.56, 0.65, 0.05])
  f.box('#fff089', [x, y - 0.15, z + 0.08], [0.53, 0.28, 0.04])
  f.box(timber, [x, y, z + 0.1], [0.055, 0.71, 0.05])
  f.box(timber, [x, y, z + 0.1], [0.6, 0.055, 0.05])
  f.box(oak, [x, y - 0.44, z], [0.95, 0.1, 0.29])
}
export function cottage(stage: number, dye: number, shed = false) {
  const f = new Facets()
  if (stage === 0) {
    for (const s of [-1, 1])
      for (const k of [-1, 1]) f.box(oak, [s * 1.14, 0.22, k * 1.04], [0.09, 0.48, 0.09])
    for (let i = 0; i < 3; i++)
      f.box('#c58b50', [-0.4, 0.052 + i * 0.102, 0.8], [2, 0.1, 0.23], [0, i * 0.08, 0])
    return mesh(f)
  }
  const stone = ['#868082', '#aea299', '#c7b39e', '#8a8384']
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      f.box(stone[(i + 3 * j) % 4], [(i - 1.5) * 0.71, 0.16, (j - 1.5) * 0.65], [0.69, 0.34, 0.63])
  if (stage === 1) {
    for (let i = 0; i < 4; i++) log(f, 0, 0.48, i * 0.3 - 0.6, 2.4, 0.145)
    return mesh(f)
  }
  for (const x of [-1.24, 1.24]) {
    f.box(timber, [x, 2.22, 0], [0.22, 0.24, 2.8])
    for (const z of [-1.12, 0, 1.12]) {
      f.box(timber, [x, 1.27, z], [0.2, 2.17, 0.2])
      f.rod(oak, [x, 1.5, z], [x, 2.2, z + (z > 0 ? -0.67 : 0.67)], 0.09)
    }
  }
  for (const z of [-1.15, 0, 1.15]) {
    f.box(oak, [0, 2.17, z], [2.7, 0.2, 0.22])
    for (const x of [-1, 1]) f.rod(timber, [x * 1.48, 2.18, z], [0, 3.87, z], 0.115)
  }
  if (stage === 2) {
    barrel(f, -1.03, 1.24)
    return mesh(f)
  }
  if (shed) {
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 5 - i; j++) log(f, 0, 0.51 + i * 0.32, (j + i / 2) * 0.38 - 0.68, 2.6, 0.18)
    barrel(f, 1.34, 1.28)
  } else {
    f.box('#f1ca8e', [0, 1.26, 0], [2.37, 1.85, 2.23])
    for (let i = 0; i < 6; i++) f.box('#e9b870', [0, 2.27 + i * 0.24, 0], [2.35 - i * 0.39, 0.25, 2.25])
    for (const s of [-1, 1]) {
      f.box(timber, [0, 0.51, s * 1.15], [2.66, 0.15, 0.14])
      f.box(timber, [0, 2.9, s * 1.15], [0.13, 1.5, 0.14])
      f.box(timber, [1.19 * s, 0.52, 0], [0.14, 0.17, 2.4])
      f.rod(timber, [1.19 * s, 0.55, -0.98], [1.19 * s, 2.19, -0.06], 0.1)
      f.rod(timber, [1.19 * s, 0.55, 0.98], [1.19 * s, 2.19, 0.06], 0.1)
      windowFrame(f, 0, 2.77, s * 1.18)
    }
    f.box(timber, [-0.46, 1.12, 1.18], [0.95, 1.64, 0.16])
    for (let i = 0; i < 4; i++) f.box(oak, [-0.76 + i * 0.2, 1.09, 1.3], [0.18, 1.47, 0.1])
    for (const h of [0.6, 1.47]) f.box(iron, [-0.47, h, 1.36], [0.8, 0.07, 0.04])
    f.gem(brass, [-0.19, 1.08, 1.39], [0.08, 0.08, 0.08])
    f.box('#9e8878', [-0.46, 0.18, 1.46], [1.1, 0.28, 0.41])
    windowFrame(f, 0.64, 1.41, 1.22)
    for (let i = 0; i < 6; i++) f.box(stone[i % 4], [0.9, 2.76 + i * 0.25, -0.56], [0.53, 0.24, 0.53])
    f.box('#644245', [0.9, 4.25, -0.56], [0.69, 0.18, 0.69])
    barrel(f, -1.34, 1.36)
  }
  roof(f, 2.1, dye)
  return mesh(f)
}
export function pine(i: number) {
  const f = new Facets(),
    rand = random(24 + i * 810)
  f.tube('#693c29', [0, 1, 0], 0.11, 0.28, 2.15, 8)
  const greens = [
    ['#103c38', '#135747', '#207153', '#348959', '#64a751'],
    ['#103440', '#134656', '#21675e', '#378465', '#519467'],
    ['#603a20', '#af511d', '#dc6b23', '#ed8b23', '#ffb739'],
  ][i]
  for (let j = 0; j < 5; j++) {
    const r = 1.46 - j * 0.226
    f.tube(greens[j], [0, 1.4 + j * 0.69, 0], 0, r, 1.95, 9, [0, j * 0.36, 0])
    if (j < 4)
      for (let k = 0; k < 6; k++) {
        const a = (k * tau) / 6 + j
        f.tube(
          greens[j],
          [r * 0.64 * Math.cos(a), 1.24 + j * 0.69 + rand() * 0.24, r * 0.64 * Math.sin(a)],
          0,
          r * 0.43,
          1.4,
          5,
          [0.36 * Math.sin(-a), 0, 0.36 * Math.cos(a)],
        )
      }
  }
  return mesh(f)
}
export function supplies(kind: number) {
  const f = new Facets()
  if (kind === 1) {
    for (let j = 0; j < 3; j++)
      log(f, 0, 0.16 + (j === 2 ? 0.245 : 0), j === 2 ? 0 : j * 0.29 - 0.145, 1.2, 0.14)
  }
  if (kind === 2)
    for (let j = 0; j < 3; j++)
      f.gem('#b0a6a2', [j * 0.34 - 0.33, 0.21, (j % 2) * 0.2], [0.32, 0.29, 0.34], 0)
  if (kind === 3) {
    f.tube(oak, [0, 0.18, 0], 0.41, 0.3, 0.36, 9)
    for (let i = 0; i < 7; i++)
      f.gem('#cf2642', [0.22 * Math.cos(i), 0.39, 0.22 * Math.sin(i)], [0.14, 0.14, 0.14])
  }
  return mesh(f)
}
export function cart() {
  const f = new Facets()
  for (const s of [-1, 1]) {
    f.box(timber, [s * 0.52, 0.6, 0.45], [0.1, 0.1, 2.8])
    for (let i = 0; i < 3; i++) f.box(oak, [s * 0.6, 0.68 + i * 0.18, 0], [0.09, 0.16, 1.79])
    for (let j = 0; j < 6; j++)
      f.box(timber, [s * 0.75, 0.54, 0], [0.09, 0.07, 1.1], [(j * Math.PI) / 6, 0, 0])
    f.add(new T.TorusGeometry(0.51, 0.075, 5, 12), iron, [s * 0.75, 0.54, 0], [0, Math.PI / 2, 0])
  }
  for (let i = 0; i < 6; i++) f.box(oak, [0, 0.54, i * 0.29 - 0.73], [1.23, 0.09, 0.27])
  for (let i = 0; i < 4; i++) log(f, 0, 0.81, i * 0.33 - 0.49, 1.5, 0.15)
  return mesh(f)
}
