import {
  cycle,
  debugView,
  extent,
  module,
  pass,
  read,
  sampler,
  slot,
  texture,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import type { Module } from '../../ir/types'
import { displayModule, exposureSlot } from '../common/display'

const signature = 'fn tone_curve(color: vec3f) -> vec3f'
const curves = {
  agx: {
    description: 'AgX by Sobotka: bright colours lose saturation as film does, and hues stay.',
    code: wgsl`
      // The matrices and the polynomial are those of Blender and three.js, in Rec. 2020.
      let to_wide = mat3x3f(
        0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956);
      let inset = mat3x3f(
        0.856627153315983, 0.137318972929847, 0.11189821299995,
        0.0951212405381588, 0.761241990602591, 0.0767994186031903,
        0.0482516061458583, 0.101439036467562, 0.811302368396859);
      let outset = mat3x3f(
        1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
        -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
        -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);
      let from_wide = mat3x3f(
        1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
      var c = inset * (to_wide * color);
      c = saturate((log2(max(c, vec3f(1e-10))) + 12.47393) / (4.026069 + 12.47393));
      let c2 = c * c;
      let c4 = c2 * c2;
      c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2
        + 0.1191 * c - 0.00232;
      c = pow(max(outset * c, vec3f(0.0)), vec3f(2.2));
      return saturate(from_wide * c);
    `,
  },
  aces: {
    description: 'ACES 1.0 output for SDR displays, in the fit by Hill: strong contrast.',
    code: wgsl`
      let inward = mat3x3f(
        0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      let outward = mat3x3f(
        1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      // The scale brings middle grey to where the other curves have it.
      let c = inward * (color / 0.6);
      let a = c * (c + 0.0245786) - 0.000090537;
      let b = c * (0.983729 * c + 0.4329510) + 0.238081;
      return saturate(outward * (a / b));
    `,
  },
  neutral: {
    description: 'Khronos PBR Neutral: keeps colours up to 0.8 as they are and rolls off above.',
    code: wgsl`
      let least = min(color.r, min(color.g, color.b));
      let offset = select(0.04, least - 6.25 * least * least, least < 0.08);
      let c = color - offset;
      let peak = max(c.r, max(c.g, c.b));
      let start = 0.8 - 0.04;
      if (peak < start) { return c; }
      let d = 1.0 - start;
      let lower = 1.0 - d * d / (peak + d - start);
      let g = 1.0 - 1.0 / (0.15 * (peak - lower) + 1.0);
      return mix(c * (lower / peak), vec3f(lower), g);
    `,
  },
} as const
type Curve = keyof typeof curves
const curveModule = (name: Curve) => (): Module =>
  module(`tone.${name}`, {
    description: curves[name].description,
    fills: 'tone.curve',
    code: `${signature} {\n${curves[name].code}}\n`,
  })
/** Curves for `toneMapping`. Add one to the document or write a module of your own that fills
 * `tone.curve`: `extend(toneMapping(), toneCurve.aces())`. */
export const toneCurve = {
  agx: curveModule('agx'),
  aces: curveModule('aces'),
  neutral: curveModule('neutral'),
} as const

/** Exposed luminance that the baked table covers: from 0 with even steps in log2 above 2^-10. */
const toe = 2 ** -10
const top = 5
const shaper = wgsl`
  fn tone_index(color: vec3f) -> vec3f {
    return saturate((log2(color + ${toe}) + 10.0) / ${(top + 10).toFixed(1)});
  }
`

/** Turns the exposed scene into the picture for an sRGB display: grading of the scene, curve,
 * grading of the picture, and dithering to 8 bits. */
export const toneMapping = defineFeature({
  id: 'toneMapping',
  category: 'post',
  description: 'Maps the range of the scene to the range of the display.',
  parameters: {
    table: parameter.choice(
      0,
      [0, 33, 65],
      'Width of a table that holds curve and grading, made again every frame. It pays off when they cost much. 0 computes them for each pixel.',
    ),
    dither: parameter.boolean(true, 'Noise below one step of 8 bits, against bands in gradients.'),
  },
  build: ({ table, dither }) => [
    displayModule,
    exposureSlot,
    slot('grade.scene', {
      description: 'Changes the exposed scene before the curve. Linear, middle grey is 0.18.',
      signature: 'fn grade_scene(color: vec3f) -> vec3f',
      fallback: 'return color;',
    }),
    slot('tone.curve', {
      description:
        'Maps exposed linear colour from 0 up to linear display colour from 0 to 1, sRGB primaries.',
      signature,
      fallback: curves.agx.code,
    }),
    slot('grade.display', {
      description: 'Changes the finished picture, encoded in sRGB from 0 to 1.',
      signature: 'fn grade_display(color: vec3f) -> vec3f',
      fallback: 'return color;',
    }),
    module('tone.chain', {
      description: 'All steps from exposed linear colour to the encoded picture.',
      uses: ['grade.scene', 'tone.curve', 'display.srgb', 'grade.display'],
      code: wgsl`
        fn tone_chain(color: vec3f) -> vec3f {
          let graded = max(grade_scene(color), vec3f(0.0));
          return saturate(grade_display(display_encode(saturate(tone_curve(graded)))));
        }
      `,
    }),
    ...(table
      ? [
          texture('tone.table', {
            description: 'The chain of tone mapping as a table.',
            format: 'rgba16float',
            shape: '3d',
            size: extent.fixed(table, table, table),
            meaning: 'encoded colour over log2 of exposed linear colour',
          }),
          cycle('tone.table', { update: update.everyFrame() }),
          pass.image('tone.table', {
            cycle: 'tone.table',
            writes: [write('tone.table', { as: 'color' })],
            program: {
              uses: ['tone.chain'],
              code: wgsl`
                fn kernel(id: vec3u) -> Out {
                  let at = vec3f(id) / ${table - 1}.0;
                  let color = max(exp2(at * ${(top + 10).toFixed(1)} - 10.0) - ${toe}, vec3f(0.0));
                  return Out(vec4f(tone_chain(color), 1.0));
                }
              `,
            },
          }),
        ]
      : []),
    pass.image('toneMapping', {
      reads: [
        read('scene.resolved', { as: 'source' }),
        ...(table ? [read('tone.table', { as: 'chain' })] : []),
      ],
      writes: [write('display.color', { as: 'color', stage: 'toneMapping' })],
      ...(table && { samplers: { smooth_: sampler() } }),
      program: {
        uses: ['exposure.factor', ...(table ? [] : ['tone.chain'])],
        code: wgsl`
          ${table ? shaper : ''}
          ${dither ? noise : ''}
          fn kernel(id: vec3u) -> Out {
            let light = max(textureLoad(source, vec2i(id.xy), 0).rgb, vec3f(0.0));
            let exposed = light * exposure_factor();
            ${
              table
                ? wgsl`
                    let at = (tone_index(exposed) * ${table - 1}.0 + 0.5) / ${table}.0;
                    var color = textureSampleLevel(chain, smooth_, at, 0.0).rgb;`
                : 'var color = tone_chain(exposed);'
            }
            ${dither ? 'color += dither(id.xy) / 255.0;' : ''}
            return Out(vec4f(saturate(color), 1.0));
          }
        `,
      },
    }),
    debugView('stops', {
      description:
        'Exposed luminance around middle grey: grey is 0.18, each step of blue or red is one stop darker or brighter.',
      resource: 'scene.resolved',
      show: 'tone_heat(value.rgb)',
      uses: ['tone.heat'],
    }),
    module('tone.heat', {
      description: 'Colours for stops around middle grey.',
      uses: ['exposure.factor'],
      code: wgsl`
        fn tone_heat(light: vec3f) -> vec3f {
          let l = dot(light, vec3f(0.2126, 0.7152, 0.0722)) * exposure_factor();
          let t = clamp(round(log2(max(l, 1e-9) / 0.18)) / 6.0, -1.0, 1.0);
          return vec3f(0.5 + 0.5 * t, 0.5 - 0.4 * abs(t), 0.5 - 0.5 * t);
        }
      `,
    }),
  ],
})

/** Noise with a triangular distribution from -1 to 1. Its error does not depend on the colour, so
 * a gradient shows neither bands nor patches of more noise (Gjoel 2016). */
const noise = wgsl`
  fn hash(v: vec3u) -> vec3u {
    // Jarzynski and Olano 2020, pcg3d.
    var x = v * 1664525u + 1013904223u;
    x.x += x.y * x.z;
    x.y += x.z * x.x;
    x.z += x.x * x.y;
    x ^= x >> vec3u(16u);
    x.x += x.y * x.z;
    x.y += x.z * x.x;
    x.z += x.x * x.y;
    return x;
  }
  fn dither(pixel: vec2u) -> vec3f {
    let x = hash(vec3u(pixel, u32(view.seed)));
    let a = vec3f(x & vec3u(0xffffu)) / 65536.0;
    let b = vec3f(x >> vec3u(16u)) / 65536.0;
    return a - b;
  }
`
