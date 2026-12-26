import {
  f32,
  lifetime,
  mat3x3f,
  module,
  pass,
  read,
  sampler,
  texture,
  vec3f,
  wgsl,
  write,
  extent,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import type { HostModule } from '../../host/types'
import { toHalf } from '../common/half'
import type { CubeLut } from './cube'
import { fail } from '../../ir/fault'

type Row = readonly [number, number, number]
type Matrix = readonly [Row, Row, Row]
const multiply = (a: Matrix, b: Matrix) =>
  a.map((row) =>
    [0, 1, 2].map((k) => row[0] * b[0][k] + row[1] * b[1][k] + row[2] * b[2][k]),
  ) as unknown as Matrix
const apply = (m: Matrix, v: Row) =>
  m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as unknown as Row

/** sRGB to the cone responses of Bradford, and back. */
const toCones = multiply(
  [
    [0.8951, 0.2664, -0.1614],
    [-0.7502, 1.7135, 0.0367],
    [0.0389, -0.0685, 1.0296],
  ],
  [
    [0.4123908, 0.35758434, 0.18048079],
    [0.21263901, 0.71516868, 0.07219232],
    [0.01933082, 0.11919478, 0.95053215],
  ],
)
function invert(m: Matrix): Matrix {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const s = 1 / (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g))
  return [
    [(e * i - f * h) * s, (c * h - b * i) * s, (b * f - c * e) * s],
    [(f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s],
    [(d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s],
  ]
}
/** Chromaticity of light of a temperature: daylight from 4000 K on, a black body below. */
function whitePoint(kelvin: number, tint: number): readonly [number, number] {
  const t = 1000 / kelvin
  let x: number
  let y: number
  if (kelvin >= 4000) {
    // CIE 15:2004, daylight.
    x =
      kelvin <= 7000
        ? 0.244063 + 0.09911 * t + 2.9678 * t ** 2 - 4.607 * t ** 3
        : 0.23704 + 0.24748 * t + 1.9018 * t ** 2 - 2.0064 * t ** 3
    y = -3 * x * x + 2.87 * x - 0.275
  } else {
    // Kim et al. 2002, black body.
    x = 0.17991 + 0.8776956 * t - 0.2343589 * t ** 2 - 0.2661239 * t ** 3
    y =
      kelvin < 2222
        ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
        : -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
  }
  // Tint moves across the row of temperatures in CIE 1960, where equal steps look equal.
  const scale = -2 * x + 12 * y + 3
  const [u, v] = [(4 * x) / scale, (6 * y) / scale + 0.05 * tint]
  const back = 2 * u - 8 * v + 4
  return [(3 * u) / back, (2 * v) / back]
}
/** The matrix for linear sRGB that makes light of this temperature look like that of 6500 K. */
export function whiteBalance(kelvin: number, tint: number): Matrix {
  const conesOf = ([x, y]: readonly [number, number]) =>
    apply(multiply(toCones, invert(fromSrgb)), [x / y, 1, (1 - x - y) / y])
  const [from, to] = [conesOf(whitePoint(kelvin, tint)), conesOf(whitePoint(6500, 0))]
  const scaled: Matrix = [
    [to[0] / from[0], 0, 0],
    [0, to[1] / from[1], 0],
    [0, 0, to[2] / from[2]],
  ]
  return multiply(invert(toCones), multiply(scaled, toCones))
}
const fromSrgb: Matrix = [
  [0.4123908, 0.35758434, 0.18048079],
  [0.21263901, 0.71516868, 0.07219232],
  [0.01933082, 0.11919478, 0.95053215],
]
const one = { minimum: 0, maximum: 10 }

/** Corrects the colours of the exposed scene. With its defaults it changes nothing. Slope, offset
 * and power are the CDL of the ASC, applied like contrast in the logarithmic space ACEScct. */
export const colorGrading = defineFeature({
  id: 'grading',
  category: 'post',
  description: 'White balance, contrast, saturation and a colour decision list.',
  parameters: {
    exposure: parameter.number(0, 'Brightens everything.', { minimum: -16, maximum: 16, unit: 'EV' }),
    temperature: parameter.number(6500, 'Colour of the light that shall look white.', {
      ...{ minimum: 1700, maximum: 25000 },
      unit: 'K',
    }),
    tint: parameter.number(0, 'Of that light, from magenta (-1) to green (1).', {
      minimum: -1,
      maximum: 1,
    }),
    contrast: parameter.number(1, 'Stretches the stops around middle grey.', one),
    saturation: parameter.number(1, 'Distance of colours from grey of equal luminance.', one),
    slope: parameter.vector([1, 1, 1], 'Factor per channel.', one),
    offset: parameter.vector([0, 0, 0], 'Added per channel. 0.057 is one stop.', {
      minimum: -2,
      maximum: 2,
    }),
    power: parameter.vector([1, 1, 1], 'Exponent per channel.', { minimum: 0.05, maximum: 10 }),
  },
  build: (options) => {
    const { exposure, temperature, tint, contrast, saturation, slope, offset, power } = options
    const balance = whiteBalance(temperature, tint)
    // Columns, as WGSL stores them.
    const columns = [0, 1, 2].flatMap((k) => balance.map((row) => row[k] * 2 ** exposure))
    const curved =
      contrast !== 1 || [...slope, ...power].some((v) => v !== 1) || offset.some((v) => v !== 0)
    return module('grading.scene', {
      description: 'Corrects the colours of the scene.',
      fills: 'grade.scene',
      uniforms: {
        grading_balance: mat3x3f(columns),
        grading_saturation: f32(saturation),
        ...(curved && {
          grading_contrast: f32(contrast),
          grading_slope: vec3f(slope),
          grading_offset: vec3f(offset),
          grading_power: vec3f(power),
        }),
      },
      code: wgsl`
        ${
          curved
            ? wgsl`
                // S-2016-001, ACEScct.
                fn grading_log(c: vec3f) -> vec3f {
                  let low = 10.5402377416545 * c + 0.0729055341958355;
                  let high = (log2(max(c, vec3f(1e-10))) + 9.72) / 17.52;
                  return select(high, low, c <= vec3f(0.0078125));
                }
                fn grading_linear(c: vec3f) -> vec3f {
                  let low = (c - 0.0729055341958355) / 10.5402377416545;
                  let high = exp2(c * 17.52 - 9.72);
                  return select(high, low, c <= vec3f(0.155251141552511));
                }`
            : ''
        }
        fn grade_scene(color: vec3f) -> vec3f {
          var c = u.grading_balance * color;
          ${
            curved
              ? wgsl`
                  // 0.4135884 is middle grey.
                  var e = (grading_log(max(c, vec3f(0.0))) - 0.4135884) * u.grading_contrast + 0.4135884;
                  e = pow(max(e * u.grading_slope + u.grading_offset, vec3f(0.0)), u.grading_power);
                  c = max(grading_linear(e), vec3f(0.0));`
              : ''
          }
          let grey = dot(c, vec3f(0.2126, 0.7152, 0.0722));
          return max(mix(vec3f(grey), c, u.grading_saturation), vec3f(0.0));
        }
      `,
    })
  },
})

/** Applies a 3D table to the finished picture. `colorLutHost` supplies the table. */
export const colorLut = defineFeature({
  id: 'grading.lut',
  category: 'post',
  description: 'Changes the picture by a three-dimensional table.',
  parameters: {
    size: parameter.integer(33, 'Width of the table.', { minimum: 2, maximum: 65 }),
    strength: parameter.number(1, 'Share of the table in the result.', { minimum: 0, maximum: 1 }),
  },
  build: ({ size, strength }) => [
    texture('grading.lut', {
      description: 'Encoded colour of the output over encoded colour of the input.',
      format: 'rgba16float',
      shape: '3d',
      size: extent.fixed(size, size, size),
      lifetime: lifetime.external(),
    }),
    pass.host('grading.lut', {
      description: 'Uploads the table when it has changed.',
      operation: 'grading.lut',
      writes: [write('grading.lut', { mode: 'modify' })],
    }),
    module('grading.lookup', {
      description: 'Interpolates the table.',
      fills: 'grade.display',
      reads: [read('grading.lut', { as: 'grading_lut' })],
      samplers: { grading_smooth: sampler() },
      uniforms: { grading_strength: f32(strength) },
      code: wgsl`
        fn grade_display(color: vec3f) -> vec3f {
          let at = (saturate(color) * ${size - 1}.0 + 0.5) / ${size}.0;
          let graded = textureSampleLevel(grading_lut, grading_smooth, at, 0.0).rgb;
          return mix(color, graded, u.grading_strength);
        }
      `,
    }),
  ],
})

/** Supplies the table of `colorLut`. `table` is asked every frame, so it may change; a table that
 * was changed must be a new object. */
export function colorLutHost(table: () => CubeLut): HostModule {
  return {
    id: 'grading.lut',
    operations: {
      'grading.lut': (context) => {
        const state = context.state('view', () => ({
          table: null as CubeLut | null,
          generation: -1 as number | null,
        }))
        const lut = table()
        const generation = context.generation('grading.lut')
        if (state.table === lut && state.generation === generation) return
        const target = context.resource('grading.lut')
        const width = target.kind === 'texture' && target.size.kind === 'fixed' ? target.size.width : 0
        if (lut.size !== width)
          fail(
            'lutSize',
            ['grading.lut'],
            `The table is ${lut.size} wide, but colorLut was built for ${width}`,
            { size: lut.size, expected: width },
            'validation',
          )
        for (let layer = 0; layer < width; layer++) {
          const slice = new Uint16Array(width * width * 4)
          for (let i = 0; i < width * width; i++) {
            const from = (layer * width * width + i) * 3
            for (let c = 0; c < 3; c++) slice[i * 4 + c] = toHalf(lut.data[from + c])
            slice[i * 4 + 3] = toHalf(1)
          }
          context.writeTexture('grading.lut', { x: 0, y: 0, layer, width, height: width }, slice)
        }
        Object.assign(state, { table: lut, generation })
      },
    },
  }
}
