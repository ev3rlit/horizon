import { calibratedSurface } from './calibration'
import { conditions } from './conditions'
import { imageMaskFunction } from './image-mask'
import { operators } from './operators'
import { collection } from './collection'
import {
  entry,
  link,
  location as atPoint,
  distance as metres,
  scalar,
  matter,
  rgb as linear,
} from './palette'
export { brickDefaults } from './operators'
export { type MaterialPaletteEntry } from './palette'
import { z } from 'zod'
import {
  materialFunction as declare,
  materialName as name,
  materialRef as ref,
  type MaterialFunction,
} from './source'
import { field } from './field'
import { color, layer, surface } from './surface'
import { point } from './point'

const seed = z.int().min(0).max(1e6)
const ratio = z.number().min(0).max(1)
const input = z.union([z.number(), ref])
const unit = z.union([ratio, ref])
const triple = z.tuple([ratio, ratio, ratio])
const transferRamp = z
  .array(z.tuple([ratio, ratio]))
  .min(1)
  .max(17)
const nonnegative = z.number().min(0)
const transferSchema = z.strictObject({
  luminance: transferRamp,
  roughness: transferRamp,
  saturation: nonnegative,
  gains: z.tuple([nonnegative, nonnegative, nonnegative]),
})
const value = { value: { kind: 'field', unit: 'ratio' } } as const
const rgb = { value: { kind: 'color', unit: 'linear' } } as const
const location = { value: { kind: 'point', unit: 'm' } } as const
const result = { value: { kind: 'surface' } } as const
const space = z.strictObject({
  as: name,
  at: ref.optional(),
  sizeM: z.number().min(0.00001).max(100000),
  seed,
})

export const materialInputDefaults = Object.freeze({
  'weather.rain': 0,
  'weather.snow': 0,
  'weather.humidity': 0,
  'weather.cloudCoverage': 0,
  'gas.health': 1,
  'gas.damage': 0,
  'gas.wetness': 0,
  'gas.dirt': 0,
  'gas.heat': 0,
})
const inputIds = Object.keys(materialInputDefaults) as (keyof typeof materialInputDefaults)[]
/** Only the enumerated host signals are readable. Files are decoded by the host before composition. */
export const materialPrimitives: Readonly<Record<string, MaterialFunction>> = Object.freeze({
  'input@1': declare(
    z.strictObject({ as: name, input: z.enum(inputIds).default('weather.rain') }),
    value,
    (o) => ({ value: field.input(o.input) }),
  ),
  'imageMask@1': imageMaskFunction,
  ...operators.functions,
  ...conditions.functions,
  ...collection.functions,
  'point@1': declare(
    z.strictObject({ as: name, space: z.enum(['object', 'world', 'uv']) }),
    location,
    (o) => ({
      value:
        o.space === 'object'
          ? point.object({ shared: true })
          : o.space === 'uv'
            ? point.uv()
            : point.world(),
    }),
  ),
  'warp@1': declare(
    z.strictObject({ as: name, at: ref, offsetM: z.tuple([input, input, input]) }),
    location,
    (o, read) => {
      const [x, y, z] = o.offsetM.map((v) => (typeof v === 'number' ? v : read(v, 'field', 'm')))
      return { value: point.warp(read(o.at, 'point', 'm'), [x, y, z]) }
    },
  ),
  'distance@1': declare(
    z.strictObject({ as: name, from: ref, scaleM: z.number() }),
    { value: { kind: 'field', unit: 'm' } },
    (o, read) => ({ value: field.multiply(read(o.from, 'field', 'ratio'), o.scaleM) }),
  ),
  'noise@1': declare(
    space.extend({
      octaves: z.int().min(1).max(16),
      seedOffset: z.int().min(0).max(1000).optional(),
      gain: ratio.optional(),
      lacunarity: z.number().min(1.1).max(8).optional(),
      basis: z.enum(['simplex', 'gradient', 'value']).optional(),
    }),
    value,
    (o, read) => ({
      value: field.fbm({
        size: o.sizeM,
        seed: o.seed + (o.seedOffset ?? 0),
        octaves: o.octaves,
        gain: o.gain,
        lacunarity: o.lacunarity,
        basis: o.basis,
        at: o.at ? read(o.at, 'point', 'm') : undefined,
      }),
    }),
  ),
  'cells@1': declare(
    space.extend({ jitter: ratio.optional(), salt: z.int().min(0).max(1000).optional() }),
    { distance: value.value, edge: value.value, random: value.value, facet: value.value },
    (o, read) => {
      const cells = field.cells({
        jitter: o.jitter,
        size: o.sizeM,
        seed: o.seed,
        at: o.at ? read(o.at, 'point', 'm') : undefined,
      })
      return {
        distance: cells.distance,
        edge: cells.edge,
        random: cells.random(o.salt),
        facet: cells.facet(o.salt),
      }
    },
  ),
  'combine@1': declare(
    z.strictObject({
      as: name,
      op: z.enum(['add', 'subtract', 'multiply', 'divide', 'minimum', 'maximum']),
      left: input,
      right: input,
    }),
    value,
    (o, read) => ({
      value: field[o.op](
        typeof o.left === 'number' ? o.left : read(o.left, 'field', 'ratio'),
        typeof o.right === 'number' ? o.right : read(o.right, 'field', 'ratio'),
      ),
    }),
  ),
  'smooth@1': declare(
    z.strictObject({ as: name, from: ref, low: z.number(), high: z.number() }),
    value,
    (o, read) => ({ value: field.smooth(read(o.from, 'field', 'ratio'), o.low, o.high) }),
  ),
  'pigment@1': declare(
    z.strictObject({ as: name, dark: triple, light: triple, mask: ref }),
    rgb,
    (o, read) => ({ value: color.mix(o.dark, o.light, read(o.mask, 'field', 'ratio')) }),
  ),
  'surface@1': declare(
    z.strictObject({
      as: name,
      color: z.union([triple, ref]),
      roughness: unit,
      metallic: unit.optional(),
      occlusion: unit.optional(),
      relief: unit.optional(),
      depthM: z.number().min(0).max(1000).optional(),
    }),
    result,
    (o, read) => {
      const channel = (v: z.output<typeof unit> | undefined) =>
        typeof v === 'object' ? read(v, 'field', 'ratio') : v
      return {
        value: surface.of({
          color: Array.isArray(o.color) ? o.color : read(o.color, 'color', 'linear'),
          roughness: channel(o.roughness),
          metallic: channel(o.metallic),
          occlusion: channel(o.occlusion),
          relief: channel(o.relief),
          depth: o.depthM,
        }),
      }
    },
  ),
  'calibrate@1': declare(
    z.strictObject({
      as: name,
      from: ref,
      fit: transferSchema,
      response: z
        .strictObject({
          scale: z.number().min(0).max(16),
          slope: z.number().min(-64).max(64),
          bias: z.number().min(-80).max(80),
        })
        .optional(),
    }),
    result,
    (o, read) => {
      const value = calibratedSurface(read(o.from, 'surface'), { ...o.fit, warnings: [] })
      if (!o.response) return { value }
      // Correlate gloss with the final contour. Reuse the mapped surface and its shared fields.
      const { scale, slope, bias } = o.response
      const roughness = field.add(
        field.multiply(surface.roughness(value), scale),
        field.multiply(surface.relief(value), slope),
        bias,
      )
      return { value: surface.with(value, { roughness: field.clamp(roughness) }) }
    },
  ),
  'displace@1': declare(
    z.strictObject({
      as: name,
      from: ref,
      amount: unit,
      amplitudeM: nonnegative.max(1000),
      gain: nonnegative.max(1000).optional(),
      datumM: z.number().min(-1000).max(1000).optional(),
    }),
    result,
    (o, read) => {
      const base = read(o.from, 'surface')
      const amount = typeof o.amount === 'number' ? o.amount : read(o.amount, 'field', 'ratio')
      // Preserve a disabled layer exactly, even on a thin stack with a large datum.
      if (!o.amplitudeM && (o.gain ?? 1) === 1 && !o.datumM) return { value: base }
      return { value: surface.displace(base, amount, o) }
    },
  ),
  'coverage@1': declare(z.strictObject({ as: name, from: ref, mask: ref }), result, (o, read) => ({
    value: surface.with(read(o.from, 'surface'), {
      alpha: field.clamp(read(o.mask, 'field', 'ratio')),
    }),
  })),
  'coat@1': declare(
    z.strictObject({
      as: name,
      base: ref,
      top: ref,
      share: unit,
      follow: ratio.optional(),
      riseM: z.number().min(0).max(100).optional(),
    }),
    result,
    (o, read) => ({
      value: surface.layers(
        read(o.base, 'surface'),
        layer(
          read(o.top, 'surface'),
          typeof o.share === 'number' ? o.share : read(o.share, 'field', 'ratio'),
          { follow: o.follow, rise: o.riseM },
        ),
      ),
    }),
  ),
  'tint@1': declare(
    z.strictObject({ as: name, from: ref, gain: unit, toward: ref.optional() }),
    result,
    (o, read) => {
      const base = read(o.from, 'surface')
      // Retain gain of the original linear colour. Without a target, keep the
      // original multiply-by-a-constant plan, including its digest.
      const gain = typeof o.gain === 'number' ? o.gain : field.clamp(read(o.gain, 'field', 'ratio'))
      const initial = surface.color(base)
      const paint = o.toward
        ? color.mix(initial, read(o.toward, 'color', 'linear'), field.invert(gain))
        : color.scale(initial, gain)
      return { value: surface.with(base, { color: paint }) }
    },
  ),
})

export const materialPalette = {
  'input@1': entry(
    '환경과 게임',
    '월드 입력',
    '날씨 또는 GAS 속성을 다른 함수의 마스크나 강도에 연결합니다.',
    { input: 'weather.rain' },
  ),
  'imageMask@1': entry(
    '드로잉',
    '이미지 마스크',
    '그린 획이나 가져온 명암 이미지에 필터를 적용해 다른 함수의 마스크로 연결합니다.',
    {
      width: 64,
      height: 64,
      strokes: [
        {
          points: [
            [0.3, 0.5],
            [0.7, 0.5],
          ],
          radius: 0.1,
          value: 1,
        },
      ],
      filters: [],
      extentM: [1, 1],
      edge: 'clamp',
    },
    { at: atPoint },
  ),
  ...operators.palette,
  ...conditions.palette,
  ...collection.palette,
  'point@1': entry('좌표', '좌표계', '월드, 오브젝트 또는 메시 UV에서 패턴을 시작합니다.', {
    space: 'world',
  }),
  'warp@1': entry(
    '좌표',
    '왜곡',
    '각 축의 위치를 미터 단위 필드로 옮깁니다.',
    { at: link, offsetM: [0, 0, 0] },
    { at: atPoint, 'offsetM.0': metres, 'offsetM.1': metres, 'offsetM.2': metres },
  ),
  'distance@1': entry(
    '수학',
    '거리 환산',
    '무차원 필드를 실제 길이로 바꿉니다.',
    { from: link, scaleM: 0.01 },
    { from: scalar },
  ),
  'noise@1': entry(
    '노이즈',
    'FBM 노이즈',
    '값, 기울기 또는 심플렉스 노이즈를 겹칩니다. 단일 노이즈는 옥타브를 1로 설정합니다.',
    { sizeM: 0.06, seed: 7, seedOffset: 0, octaves: 4, gain: 0.5, lacunarity: 2, basis: 'simplex' },
    { at: atPoint },
  ),
  'cells@1': entry(
    '노이즈',
    '월리 셀',
    '가장 가까운 셀과의 거리, 경계와 셀별 난수를 만듭니다.',
    { sizeM: 0.08, seed: 7, salt: 0, jitter: 1 },
    { at: atPoint },
  ),
  'combine@1': entry(
    '수학',
    '필드 연산',
    '두 수나 필드에 사칙연산, 최솟값, 최댓값을 적용합니다.',
    { op: 'multiply', left: link, right: 0.5 },
    { left: scalar, right: scalar },
  ),
  'smooth@1': entry(
    '수학',
    '부드러운 문턱',
    '두 값 사이를 부드럽게 0에서 1로 바꿉니다.',
    { from: link, low: 0.25, high: 0.75 },
    { from: scalar },
  ),
  'pigment@1': entry(
    '색과 명암',
    '색 입히기',
    '마스크로 두 선형 RGB 색을 섞습니다.',
    { dark: [0.12, 0.05, 0.02], light: [0.61, 0.24, 0.09], mask: link },
    { mask: scalar },
  ),
  'surface@1': entry(
    '기초 표면',
    '기본 표면',
    '색, 거칠기, 금속성, 가림과 높이로 표면을 만듭니다.',
    { color: [0.52, 0.34, 0.2], roughness: 0.8, metallic: 0, occlusion: 1, relief: 0.5, depthM: 0.003 },
    { color: linear, roughness: scalar, metallic: scalar, occlusion: scalar, relief: scalar },
  ),
  'calibrate@1': entry(
    '색과 명암',
    '반사율 보정',
    '표면의 명도와 거칠기를 단조 곡선으로 조정하고 높이와 법선을 유지합니다.',
    {
      from: link,
      fit: {
        luminance: [
          [0, 0],
          [1, 1],
        ],
        roughness: [
          [0, 0],
          [1, 1],
        ],
        saturation: 1,
        gains: [1, 1, 1],
      },
    },
    { from: matter },
  ),
  'displace@1': entry(
    '기초 표면',
    '요철 합성',
    '층을 쌓은 표면에 높이를 더합니다. 0.5를 기준으로 높낮이와 기울기를 함께 바꿉니다.',
    { from: link, amount: 0.5, amplitudeM: 0.001, gain: 1, datumM: 0 },
    { from: matter, amount: scalar },
  ),
  'coverage@1': entry(
    '기초 표면',
    '구멍과 가장자리',
    '마스크가 0.5 미만인 곳을 뚫습니다. 남은 표면의 색과 높이는 보존합니다.',
    { from: link, mask: link },
    { from: matter, mask: scalar },
  ),
  'coat@1': entry(
    '기초 표면',
    '높이 기반 코팅',
    '바탕과 윗층의 높이를 고려해 경계를 혼합합니다.',
    { base: link, top: link, share: 0.5, follow: 0.5, riseM: 0.001 },
    { base: matter, top: matter, share: scalar },
  ),
  'tint@1': entry(
    '색과 명암',
    '표면 밝기',
    '입력색을 gain만큼 유지하고 나머지는 연결한 색으로 채웁니다. 색을 연결하지 않으면 검정으로 섞습니다.',
    { from: link, gain: 0.75 },
    { from: matter, gain: scalar, toward: linear },
  ),
}
