/** Evaluates tone curves and grading for known colours. */
import { colorGrading, toneCurve, toneMapping } from '../../src/features'
import { extent, feature, pass, texture, wgsl, write, type Feature, type Module } from '../../src/index'
import type { Rgb } from '../post-reference'
import { picture, postScene, renamed } from './post.kit'

export const colors: readonly Rgb[] = [
  [0, 0, 0],
  [0.001, 0.001, 0.001],
  [0.02, 0.02, 0.02],
  [0.18, 0.18, 0.18],
  [0.5, 0.5, 0.5],
  [1, 1, 1],
  [4, 4, 4],
  [16, 16, 16],
  [200, 200, 200],
  [0.8, 0.1, 0.05],
  [0.05, 0.5, 0.1],
  [0.02, 0.05, 0.6],
  [6, 0.3, 0.1],
  [0.2, 3, 0.4],
  [0.1, 0.4, 9],
]
export const curves = ['agx', 'aces', 'neutral'] as const
export const grades = {
  none: {},
  warm: { temperature: 3200 },
  tinted: { tint: 0.3 },
  grey: { saturation: 0 },
  contrast: { contrast: 1.4 },
  stop: { offset: [1 / 17.52, 1 / 17.52, 1 / 17.52] },
  bright: { exposure: 1 },
} as const
const moduleOf = (item: Feature): Module => item.implementations[0].modules![0]
const parts = [
  ...curves.map((name) => ({ name, module: toneCurve[name](), call: 'tone_curve' })),
  ...(Object.keys(grades) as (keyof typeof grades)[]).map((name) => ({
    name,
    module: moduleOf(colorGrading(grades[name])),
    call: 'grade_scene',
  })),
]
export const rows = parts.map(({ name }) => name)
const id = (name: string) => `test.${name}`
export default postScene(
  'post.numbers',
  [32, 32],
  [
    picture('return vec3f(0.18);'),
    toneMapping(),
    feature(
      'test.numbers',
      { category: 'debug', description: 'Colours before and after.' },
      ...parts.map(({ name, module, call }) =>
        renamed(module, id(name), { [call]: `run_${name}`, grading_: `${name}_` }),
      ),
      texture('test.colors', { format: 'rgba32float', size: extent.fixed(colors.length, parts.length) }),
      pass.image('test.colors', {
        effect: true,
        writes: [write('test.colors', { as: 'color' })],
        program: {
          uses: rows.map(id),
          code: wgsl`
            const COLORS = array<vec3f, ${colors.length}>(${colors.map((c) => `vec3f(${c.map((v) => v.toFixed(5)).join(', ')})`).join(', ')});
            fn kernel(id: vec3u) -> Out {
              let c = COLORS[id.x];
              switch id.y {
                ${rows.map((name, i) => `case ${i}u: { return Out(vec4f(run_${name}(c), 1.0)); }`).join('\n')}
                default: { return Out(vec4f(0.0)); }
              }
            }
          `,
        },
      }),
    ),
  ],
)
