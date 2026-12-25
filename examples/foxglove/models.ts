import {
  between,
  box,
  cone,
  cylinder,
  polyhedron,
  sphere,
  transform,
  type ModelNode,
  type XYZ,
} from '../../packages/engine/src/modeling'
import type { Species } from './rules'

// The low-poly silhouettes and proportions are local to this game.
const palette = {
  ball: sphere({ detail: 1 }),
  round: sphere({ detail: 2 }),
  lump: polyhedron('dodecahedron'),
  stone: polyhedron('icosahedron'),
  spike: cone({ segments: 7 }),
  box: box(),
  stem: cylinder({ topRadius: 0.78, segments: 8 }),
  gem: polyhedron('octahedron'),
}
export const part = (
  shape: keyof typeof palette,
  color: string,
  position: XYZ,
  scale: XYZ,
  rotation: XYZ = [0, 0, 0],
) => transform({ color, position, scale, rotation }, palette[shape])
export const ball = (color: string, p: XYZ, s: XYZ, r?: XYZ) => part('ball', color, p, s, r)
export const tip = (color: string, p: XYZ, s: XYZ, r?: XYZ) => part('spike', color, p, s, r)
export const branch = (color: string, a: XYZ, b: XYZ, r: number) =>
  between(a, b, transform({ color, scale: [r, 1, r] }, palette.stem))

const coal = '#24162f',
  cream = '#fff4d4',
  fur = '#ff741a',
  ink = '#301c2c',
  scarf = '#009a9e',
  honey = '#ffc449'
const sides = (f: (i: number) => ModelNode[]) => [-1, 1].flatMap(f)
export const fox = {
  body: [
    ball('#115168', [0, 0.66, 0], [0.39, 0.46, 0.34]),
    ball(cream, [0, 0.63, 0.23], [0.24, 0.31, 0.16]),
    part('stem', '#693438', [0, 0.53, 0], [0.41, 0.12, 0.36]),
    part('box', honey, [0, 0.53, 0.35], [0.14, 0.1, 0.04]),
    ...sides((i) => [
      branch(fur, [i * 0.3, 0.79, 0], [i * 0.52, 0.61, 0.18], 0.14),
      ball(ink, [i * 0.52, 0.61, 0.19], [0.13, 0.14, 0.14]),
    ]),
    ball(scarf, [0, 0.91, 0], [0.5, 0.18, 0.46]),
    ball('#1cdbcb', [0, 0.96, 0], [0.49, 0.13, 0.46]),
    part('gem', honey, [0, 0.85, 0.46], [0.12, 0.14, 0.06]),
    branch('#693329', [0.62, 0.13, 0.24], [0.78, 1.43, 0.18], 0.07),
    ...sides((i) => [branch(honey, [0.76, 1.23, 0.18], [0.79 + i * 0.18, 1.53, 0.18], 0.05)]),
    part('gem', '#48fff9', [0.8, 1.62, 0.18], [0.16, 0.26, 0.16]),
  ],
  head: [
    part('round', fur, [0, 0, 0], [0.6, 0.52, 0.53]),
    ...sides((i) => [
      tip(ink, [i * 0.42, 0.46, -0.06], [0.31, 0.78, 0.25], [-0.16, 0, -i * 0.35]),
      tip(fur, [i * 0.4, 0.4, -0.025], [0.32, 0.65, 0.26], [-0.16, 0, -i * 0.35]),
      tip('#ffbe91', [i * 0.43, 0.43, 0.104], [0.2, 0.42, 0.11], [0, 0, -i * 0.35]),
      ball(cream, [i * 0.27, -0.13, 0.28], [0.33, 0.24, 0.24], [0, 0, i * 0.27]),
      tip(cream, [i * 0.52, -0.083, 0.22], [0.17, 0.38, 0.13], [0, 0, -i * 1.22]),
      ball(coal, [i * 0.269, 0.044, 0.47], [0.072, 0.105, 0.05]),
      ball('#ffffff', [i * 0.255, 0.08, 0.516], [0.025, 0.029, 0.015]),
      ball('#ff9879', [i * 0.388, -0.055, 0.44], [0.078, 0.035, 0.036]),
      ball('#ffdfa1', [i * 0.24, 0.193, 0.445], [0.082, 0.032, 0.025], [0, 0, -i * 0.24]),
    ]),
    ball(cream, [0, -0.104, 0.46], [0.24, 0.18, 0.21]),
    ball(ink, [0, -0.035, 0.64], [0.088, 0.057, 0.048]),
    tip('#ff9d29', [-0.08, 0.44, 0.12], [0.17, 0.27, 0.13], [0, 0, 0.88]),
  ],
  foot: [
    ball(ink, [0, 0, 0], [0.15, 0.18, 0.23]),
    part('stem', '#9a4524', [0, 0.135, 0], [0.15, 0.18, 0.155]),
  ],
  tail: [
    ball(fur, [0, 0.19, -0.45], [0.32, 0.34, 0.56], [0.5, 0, 0]),
    tip(cream, [0, 0.57, -0.96], [0.32, 0.72, 0.31], [-0.78, 0, 0]),
  ],
  cape: [
    part('box', scarf, [0, 0, -0.42], [0.26, 0.065, 0.92], [-0.1, 0, 0]),
    part('box', '#40f0cf', [0, -0.032, -0.79], [0.27, 0.075, 0.095], [-0.1, 0, 0]),
  ],
}
const eyes = (z: number, y: number, color: string, span = 0.16) =>
  sides((i) => [
    ball(coal, [i * span, y, z], [0.124, 0.1, 0.06], [0, i * 0.3, i * 0.42]),
    ball(color, [i * span, y, z + 0.034], [0.094, 0.062, 0.05], [0, i * 0.3, i * 0.46]),
  ])
const feet = sides((i) => [ball(coal, [0.21 * i, 0.14, 0], [0.14, 0.15, 0.19])])
export const monsters: Record<Species, ModelNode[]> = {
  imp: [
    ...feet,
    ball('#402757', [0, 0.52, 0], [0.48, 0.47, 0.43]),
    ...sides((i) => [
      tip('#884098', [i * 0.36, 0.92, 0], [0.16, 0.5, 0.17], [0, 0, -0.42 * i]),
      tip('#d271b8', [i * 0.426, 1.065, 0], [0.079, 0.22, 0.083], [0, 0, -0.42 * i]),
      ball('#291939', [i * 0.415, 0.4, 0.06], [0.13, 0.16, 0.142]),
    ]),
    ...eyes(0.385, 0.615, '#ff524a'),
    tip(cream, [0.07, 0.43, 0.42], [0.044, 0.095, 0.035], [Math.PI, 0, 0]),
  ],
  cap: [
    ...feet,
    ball('#ffeead', [0, 0.54, 0], [0.43, 0.51, 0.39]),
    ball('#a03a39', [0, 0.87, 0], [0.64, 0.19, 0.6]),
    ball('#f64230', [0, 1, 0], [0.67, 0.39, 0.64]),
    ...sides((i) => [
      ball(cream, [i * 0.4, 1.23, 0.22], [0.132, 0.058, 0.13], [0.29, 0, -i * 0.51]),
      ball('#db9052', [i * 0.416, 0.385, 0.05], [0.16, 0.18, 0.16]),
      ball(ink, [i * 0.143, 0.625, 0.36], [0.048, 0.093, 0.035]),
      ball('#fd9463', [i * 0.244, 0.539, 0.311], [0.073, 0.035, 0.036]),
    ]),
    ball(cream, [-0.07, 1.385, -0.06], [0.18, 0.038, 0.16]),
    ball(cream, [0.03, 1.23, 0.46], [0.116, 0.048, 0.118], [0.67, 0, 0]),
  ],
  bat: [
    ball('#502278', [0, 0, 0], [0.34, 0.34, 0.29]),
    ...eyes(0.231, 0.05, '#ffcb26', 0.128),
    ...sides((i) => [
      tip('#742cb5', [i * 0.22, 0.29, 0], [0.135, 0.34, 0.12], [0, 0, -0.35 * i]),
      tip(cream, [i * 0.06, -0.12, 0.272], [0.04, 0.124, 0.044], [Math.PI, 0, 0]),
    ]),
  ],
  bud: [
    ...feet,
    ball('#413555', [0, 0.56, 0], [0.47, 0.51, 0.47]),
    ...eyes(0.394, 0.57, '#ff4555'),
    ...Array.from({ length: 7 }, (_, i) => {
      const a = (i * Math.PI * 2) / 7
      return part(
        'gem',
        '#9e2451',
        [Math.sin(a) * 0.37, 0.98, Math.cos(a) * 0.37],
        [0.21, 0.44, 0.21],
        [0, a, -0.69],
      )
    }),
    ball('#fc3957', [0, 1.19, 0], [0.36, 0.38, 0.37]),
    tip('#ffd766', [0, 1.53, 0], [0.17, 0.35, 0.17]),
    ...sides((i) => [
      part('gem', '#5d9437', [i * 0.47, 0.46, 0], [0.15, 0.48, 0.24], [0, 0, -1.12 * i]),
    ]),
  ],
  elder: [
    part('stem', '#6c3c39', [0, 1.2, 0], [1.15, 2.14, 0.96]),
    part('stem', '#aa6141', [0, 2.24, 0], [1.12, 0.36, 0.97]),
    ball('#951b54', [0, 1.57, 0.86], [0.93, 0.38, 0.21]),
    part('gem', '#ff5992', [0, 0.89, 1], [0.24, 0.36, 0.16]),
    ...sides((i) => [
      branch('#5a3031', [0.62 * i, 2, 0], [1.45 * i, 3.12, 0], 0.21),
      branch('#813e30', [1.17 * i, 2.74, 0], [1.9 * i, 2.97, 0], 0.14),
      tip('#ffd077', [1.5 * i, 3.29, 0], [0.19, 0.68, 0.2], [0, 0, -0.22 * i]),
      ball('#64812c', [i * 0.47, 2.47, 0.08], [0.71, 0.39, 0.91]),
      ball('#ffcf54', [i * 0.42, 1.59, 1.04], [0.235, 0.118, 0.084], [0, 0, i * 0.46]),
      ball('#673139', [1.2 * i, 1.32, 0], [0.56, 0.72, 0.58]),
      part('lump', '#95422e', [1.33 * i, 0.93, 0.46], [0.61, 0.53, 0.68]),
      ball('#432739', [0.58 * i, 0.24, 0], [0.39, 0.36, 0.49]),
    ]),
  ],
}
export const wing = [
  part('lump', '#943cca', [0.33, 0.07, 0], [0.39, 0.24, 0.082], [0, 0, 0.43]),
  tip('#58207b', [0.65, 0.22, 0], [0.14, 0.39, 0.095], [0, 0, -1.03]),
  tip('#4a155e', [0.36, -0.059, 0], [0.156, 0.35, 0.085], [0, 0, -2.94]),
]
