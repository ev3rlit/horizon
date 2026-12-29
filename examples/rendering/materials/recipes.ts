import { z } from 'zod'
import {
  color,
  field,
  point,
  layer,
  surface,
  materialName as name,
  materialRef as ref,
  materialFunction,
  materialRecipe,
  materialPrimitives,
  materialPalette,
  type MaterialPaletteEntry,
  brickDefaults,
  type Field,
  type Surface,
  type MaterialFunction,
} from '@everlight/rendering/material'
import { concrete } from './concrete'
import { rock } from './rock'
import { sand } from './sand'

/** A dimensionless mask evaluated in metre coordinates. Both the coating and the aggregate consume the very same field. */
export function spall(seed: number, amount: number) {
  const at = point.world()
  const noise = (size: number, salt: number) =>
    field.fbm({ at, size, seed: seed + salt, octaves: 4, lacunarity: 2, gain: 0.5 })
  const shift = (salt: number) => field.multiply(0.004, field.clamp(noise(0.04, salt), -1, 1))
  const warped = point.warp(at, [shift(24), shift(25), 0])
  const coarse = field.fbm({
    at: warped,
    size: 0.08,
    seed: seed + 26,
    octaves: 4,
    lacunarity: 2,
    gain: 0.5,
  })
  return field.multiply(
    amount,
    field.smooth(field.add(coarse, field.multiply(0.25, noise(0.006, 27))), 0.08, 0.22),
  )
}
/** Remove plaster, expose aggregate, and vary the same pores in height, finish and occlusion. */
export function peelWall(base: Surface, seed: number, amount: number, stain = 0) {
  if (!amount && !stain) return base
  return exposeWall(base, seed, spall(seed, amount), stain)
}

function exposeWall(base: Surface, seed: number, peel: Field, stain = 0) {
  const grains = field.cells({ size: 0.008, seed: seed + 28 }),
    pits = field.cells({ size: 0.002, seed: seed + 29 })
  const spots = (cells: typeof grains, lo: number, hi: number) =>
    field.smooth(
      field.subtract(cells.distance, field.remap(cells.random(), [0, 1], [lo, hi])),
      0.02,
      -0.02,
    )
  const exposed = field.multiply(peel, spots(grains, 0.15, 0.46)),
    open = field.multiply(peel, spots(pits, 0.05, 0.3))
  const stone = color.mix(color.hex('#837f76'), color.hex('#c6bfa9'), grains.random(1))
  const height = field.clamp(
    field.add(
      field.multiply(0.006, surface.relief(base)),
      field.multiply(-0.0015, peel),
      field.multiply(0.0007, exposed),
      field.multiply(-0.0003, open),
    ),
    0,
    0.006,
  )
  const tint = color.mix(surface.color(base), stone, exposed)
  const streaks = field.smooth(
    field.fbm({ at: point.stretch(point.world(), [1, 0.12, 1]), size: 0.05, seed: seed + 30 }),
    -0.2,
    0.4,
  )
  return surface.of({
    color: stain ? color.scale(tint, field.invert(field.multiply(0.18, stain, streaks))) : tint,
    relief: field.divide(height, 0.006),
    depth: 0.006,
    roughness: field.clamp(
      field.add(
        surface.roughness(base),
        field.multiply(0.08, peel),
        field.multiply(-0.12, exposed),
        field.multiply(0.05, open),
      ),
    ),
    occlusion: field.clamp(
      field.multiply(surface.occlusion(base), field.invert(field.multiply(0.35, open))),
    ),
  })
}
export function castWall(seed = 7, amount = 0, stain = 0): Surface {
  return peelWall(concrete({ seed }), seed, amount, stain)
}

const blend = (low: string, high: string, t: ReturnType<typeof field.constant>) =>
  color.mix(color.hex(low), color.hex(high), t)
const materials = {
  concrete: (seed: number) => castWall(seed),
  marble: (seed: number) => {
    const vein = field.smooth(
      field.absolute(
        field.fbm({ size: 0.23, octaves: 6, seed, at: point.stretch(point.world(), [1, 2.3, 1]) }),
      ),
      0.005,
      0.085,
    )
    return surface.of({
      color: blend('#625e59', '#e5dfd6', vein),
      roughness: field.remap(vein, [0, 1], [0.32, 0.16]),
      relief: vein,
      depth: 0.00006,
    })
  },
  sand: (seed: number) => sand({ seed }),
  brushed: (seed: number) => {
    const groove = field.fbm({
      at: point.stretch(point.world(), [0.012, 1, 1]),
      size: 0.0016,
      octaves: 3,
      seed,
    })
    return surface.of({
      color: color.hex('#c3c1bd'),
      metallic: 1,
      roughness: field.add(0.3, field.multiply(groove, 0.1)),
      relief: field.remap(groove, [-1, 1]),
      depth: 0.00005,
    })
  },
  weave: (seed: number) => {
    const threads = (x: number) =>
      field.waves({
        direction: [x, 1 - x, 0],
        length: 0.003,
        shift: field.multiply(0.03, field.noise({ size: 0.01, seed: seed + x })),
      })
    const cross = (x: number) => field.waves({ direction: [x, 1 - x, 0], length: 0.006, shift: 0.125 })
    const lift = field.multiply(0.25, cross(0), cross(1))
    const warp = field.add(threads(1), lift),
      weft = field.subtract(threads(0), lift)
    const over = field.smooth(field.subtract(warp, weft), -0.12, 0.12)
    return surface.of({
      color: blend('#506177', '#91a1ae', over),
      relief: field.remap(field.maximum(warp, weft), [-1.25, 1.25]),
      depth: 0.0006,
      roughness: 0.86,
    })
  },
  wood: (seed: number) => {
    // Across the log the annual rings are circular. In a longitudinal cut the same rings bend around knots.
    const square = (x: ReturnType<typeof field.constant>) => field.multiply(x, x)
    const y = field.add(field.coordinate('y'), 0.38)
    const z = field.add(field.coordinate('z'), 0.12)
    const fibre = point.stretch(point.world(), [0.17, 1, 1])
    const knot = field.cells({ at: point.stretch(point.world(), [0.55, 1, 1]), size: 0.18, seed })
    const bulge = field.smooth(knot.distance, 0.43, 0)
    const radius = field.power(field.add(square(y), square(z)), 0.5)
    const phase = field.add(
      field.multiply(radius, 1 / 0.012),
      field.multiply(0.62, field.fbm({ size: 0.12, seed, at: fibre })),
      field.multiply(bulge, 1.9),
    )
    const rings = field.remap(field.sine(phase), [-1, 1])
    const thread = field.noise({ size: 0.002, at: fibre, seed: seed + 1 })
    const tone = field.clamp(
      field.add(rings, field.multiply(thread, 0.16), field.multiply(bulge, -0.65)),
    )
    return surface.of({
      color: blend('#693e25', '#bd885c', tone),
      roughness: field.add(0.58, field.multiply(thread, 0.08)),
      relief: field.mix(rings, tone, 0.5),
      depth: 0.00024,
    })
  },
  rock: (seed: number) => rock({ seed }),
  forest: (seed: number) => {
    const leaves = field.cells({ size: 0.047, seed, at: point.stretch(point.world(), [0.72, 1.55, 1]) })
    const leaf = field.smooth(leaves.distance, 0.46, 0.28)
    const soil = field.fbm({ size: 0.09, seed: seed + 1, gain: 0.62 })
    return surface.of({
      color: color.mix(
        blend('#30251a', '#615138', field.remap(soil, [-0.4, 0.4])),
        blend('#745329', '#a99652', leaves.random()),
        leaf,
      ),
      roughness: 0.91,
      depth: 0.014,
      relief: field.clamp(field.add(0.46, field.multiply(soil, 0.33), field.multiply(leaf, 0.19))),
    })
  },
}
type Family = keyof typeof materials | 'brick' | 'rust'
export const materialFamilies: Family[] = [
  'concrete',
  'brick',
  'marble',
  'sand',
  'brushed',
  'rust',
  'weave',
  'wood',
  'rock',
  'forest',
]
const seed = z.int().min(0).max(999900),
  unit = z.number().min(0).max(1)
const out = { value: { kind: 'surface' } } as const
const cast = materialFunction(z.strictObject({ as: name, seed }), out, (o) => ({
  value: castWall(o.seed),
}))
// This is the same corrosion stack as the original metal study. The recipe itself is the
// executable definition, so unfolding it never switches between two implementations.
const rustSeed = { arg: 'seed' }
const rustRecipe = materialRecipe(
  {
    use: 'rust@1',
    inputs: { seed: { kind: 'number', unit: 'seed', min: 0, max: 999900 } },
    body: {
      version: 1,
      compose: [
        { use: 'point@1', options: { as: 'metalSpace', space: 'world' } },
        {
          use: 'fractal@1',
          options: {
            as: 'flakes',
            at: { ref: 'metalSpace' },
            seed: rustSeed,
            sizeM: 0.03,
            octaves: 6,
            gain: 0.6,
            lacunarity: 2.03,
            mode: 'billow',
            basis: 'simplex',
          },
        },
        {
          use: 'noise@1',
          options: {
            as: 'age',
            at: { ref: 'metalSpace' },
            seed: rustSeed,
            seedOffset: 1,
            sizeM: 0.09,
            octaves: 4,
          },
        },
        {
          use: 'combine@1',
          options: { as: 'patina', op: 'multiply', left: { ref: 'age' }, right: 0.5 },
        },
        {
          use: 'combine@1',
          options: { as: 'oxide', op: 'add', left: { ref: 'flakes' }, right: { ref: 'patina' } },
        },
        {
          use: 'gradient@1',
          options: {
            as: 'oxideColor',
            from: { ref: 'oxide' },
            stops: [
              [0, color.hex('#3a1d12').literals!],
              [0.4, color.hex('#7a3a18').literals!],
              [0.8, color.hex('#b0602a').literals!],
            ],
          },
        },
        {
          use: 'remap@1',
          options: { as: 'scaleHeight', from: { ref: 'flakes' }, source: [0, 1], target: [0, 1] },
        },
        {
          use: 'remap@1',
          options: { as: 'pitting', from: { ref: 'flakes' }, source: [0, 0.4], target: [0.6, 1] },
        },
        {
          use: 'surface@1',
          options: {
            as: 'corrosion',
            color: { ref: 'oxideColor' },
            roughness: 0.92,
            relief: { ref: 'scaleHeight' },
            depthM: 0.0015,
            occlusion: { ref: 'pitting' },
          },
        },
        { use: 'brushed@1', options: { as: 'steel', seed: rustSeed } },
        { use: 'spall@1', options: { as: 'damage', seed: rustSeed, amount: 1 } },
        { use: 'combine@1', options: { as: 'bare', op: 'subtract', left: 1, right: { ref: 'damage' } } },
        {
          use: 'coat@1',
          options: {
            as: 'weathered',
            base: { ref: 'corrosion' },
            top: { ref: 'steel' },
            share: { ref: 'bare' },
          },
        },
      ],
    },
    outputs: { value: { ref: 'weathered' } },
  },
  out,
)
export const functions: Record<string, MaterialFunction> = {
  ...materialPrimitives,
  'rust@1': { ...rustRecipe, schema: z.strictObject({ as: name, seed }) },
  'spall@1': materialFunction(
    z.strictObject({ as: name, seed, amount: unit }),
    { value: { kind: 'field', unit: 'ratio' } },
    (o) => ({ value: spall(o.seed, o.amount) }),
  ),
  'expose@1': materialFunction(
    z.strictObject({ as: name, seed, from: ref, mask: ref, stain: unit.optional() }),
    out,
    (o, read) => ({
      value: exposeWall(read(o.from, 'surface'), o.seed, read(o.mask, 'field', 'ratio'), o.stain),
    }),
  ),
  'crystalSand@1': materialFunction(z.strictObject({ as: name, seed, amount: unit }), out, (o) => {
    const grains = field.cells({ size: 0.003, seed: o.seed })
    const core = field.smooth(grains.distance, 0.47, 0.15)
    const grain = field.multiply(o.amount, core)
    const rock = blend('#a88758', '#e4c897', grains.random())
    const fine = field.fbm({ size: 0.027, seed: o.seed + 1, octaves: 4 })
    return {
      value: surface.of({
        color: color.mix(color.hex('#c6a675'), rock, grain),
        roughness: field.subtract(0.91, field.multiply(0.23, grain)),
        relief: field.clamp(field.add(0.44, field.multiply(0.2, fine), field.multiply(0.23, grain))),
        depth: 0.002,
      }),
    }
  }),
  ...Object.fromEntries(
    materialFamilies
      .filter((k) => k !== 'brick' && k !== 'rust')
      .map((k) => [
        k + '@1',
        materialFunction(z.strictObject({ as: name, seed }), out, (o) => ({
          value: materials[k](o.seed),
        })),
      ]),
  ),
  'cast@1': cast,
  'tone@1': materialFunction(z.strictObject({ as: name, from: ref, gain: unit }), out, (o, read) => {
    const base = read(o.from, 'surface')
    return {
      value: surface.with(base, {
        color: color.scale(surface.color(base), o.gain),
        roughness: field.curve(surface.roughness(base), [
          [0, 0],
          [0.88, 0.78431],
          [1, 1],
        ]),
      }),
    }
  }),
  'cover@1': materialFunction(z.strictObject({ as: name, below: ref, top: ref }), out, (o, read) => ({
    value: surface.layers(
      read(o.below, 'surface'),
      layer(read(o.top, 'surface'), field.smooth(surface.relief(surface.below()), 0.45, 0.15)),
    ),
  })),
  'wet@1': materialFunction(
    z.strictObject({
      as: name,
      from: ref,
      input: z.literal('weather.rain'),
      amount: z.union([unit, ref]).optional(),
      porosity: unit.optional(),
      residual: unit.optional(),
    }),
    out,
    (o, read) => {
      const rain = field.input(o.input)
      const moisture = o.residual === undefined ? rain : field.mix(o.residual, 1, rain)
      const factor = typeof o.amount === 'object' ? read(o.amount, 'field', 'ratio') : o.amount
      const wet = factor === undefined ? moisture : field.clamp(field.multiply(moisture, factor))
      return { value: surface.wet(read(o.from, 'surface'), wet, { porosity: o.porosity }) }
    },
  ),
  'peel@1': materialFunction(
    z.strictObject({ as: name, from: ref, amount: unit, stain: unit.optional(), seed }),
    out,
    (o, read) => ({ value: peelWall(read(o.from, 'surface'), o.seed, o.amount, o.stain) }),
  ),
}
/** Use the same source envelope for each family and for its saved variants. */
export function familySource(family: Family, seed = 7) {
  return {
    kind: 'rendering.source',
    version: 1,
    id: 'study',
    program: {
      version: 1,
      compose: [
        { use: 'room@1', options: {} },
        {
          use: 'finish@1',
          options: {
            id: family,
            body: {
              version: 1,
              compose: [
                {
                  use: family + '@1',
                  options: { as: 'base', seed, ...(family === 'brick' ? brickDefaults : {}) },
                },
              ],
            },
            out: { ref: 'base' },
          },
        },
      ],
    },
  }
}

const link = { ref: '' },
  matter = { kind: 'surface' },
  scalar = { kind: 'field', unit: 'ratio' }
function item(
  category: string,
  label: string,
  description: string,
  defaults: Record<string, unknown>,
  inputs: MaterialPaletteEntry['inputs'] = {},
): MaterialPaletteEntry {
  return { category, label, description, defaults, inputs }
}
export const functionPalette: Record<string, MaterialPaletteEntry> = {
  ...materialPalette,
  'concrete@1': item('건축', '콘크리트', '기포와 골재를 담은 타설면을 만듭니다.', { seed: 7 }),
  'marble@1': item('암석', '대리석', '밝고 어두운 광물 결이 흐르는 연마면을 만듭니다.', { seed: 7 }),
  'sand@1': item('기후', '모래', '바람이 정렬한 모래 언덕과 낱알을 만듭니다.', { seed: 7 }),
  'brushed@1': item('금속', '헤어라인 금속', '한 축으로 연마한 얇은 금속 홈을 만듭니다.', { seed: 7 }),
  'rust@1': item('금속', '녹슨 금속', '산화층 사이로 연마된 금속을 노출합니다.', { seed: 7 }),
  'weave@1': item('직물', '직조', '날실과 씨실이 교대로 위로 올라오는 천을 만듭니다.', { seed: 7 }),
  'wood@1': item('목재', '목재', '나이테를 옹이 주위로 굽히고 섬유를 더합니다.', { seed: 7 }),
  'rock@1': item('암석', '바위', '암석의 큰 굴곡과 미세한 조직을 만듭니다.', { seed: 7 }),
  'forest@1': item('식생', '낙엽층', '흙 위에 낙엽이 쌓인 표면을 만듭니다.', { seed: 7 }),
  'spall@1': item('균열', '박리 마스크', '콘크리트가 떨어져 나갈 위치를 찾습니다.', {
    seed: 7,
    amount: 0.75,
  }),
  'cast@1': item('건축', '타설 벽', '박리 실험용 벽을 만듭니다.', { seed: 7 }),
  'tone@1': item(
    '색과 명암',
    '톤 조절',
    '색을 낮추고 거칠기에 커브를 적용합니다.',
    { from: link, gain: 0.9 },
    { from: matter },
  ),
  'cover@1': item(
    '기초 표면',
    '홈 채우기',
    '바탕의 낮은 곳을 표면으로 채웁니다.',
    { below: link, top: link },
    { below: matter, top: matter },
  ),
  'expose@1': item(
    '균열',
    '골재 노출',
    '지정한 영역에 골재와 기포를 드러냅니다.',
    { seed: 7, from: link, mask: link, stain: 0.1 },
    { from: matter, mask: scalar },
  ),
  'crystalSand@1': item('기후', '결정 모래', '결정의 면과 모래 알갱이를 섞습니다.', {
    seed: 7,
    amount: 0.8,
  }),
  'wet@1': item(
    '수분',
    '빗물',
    '남은 습기와 강우량에 따라 바탕을 적십니다.',
    { from: link, input: 'weather.rain', amount: 1, residual: 0.2, porosity: 0.7 },
    { from: matter, amount: scalar },
  ),
  'peel@1': item(
    '균열',
    '콘크리트 박리',
    '부서진 벽의 골재와 얼룩을 나타냅니다.',
    { from: link, amount: 0.8, stain: 0.2, seed: 7 },
    { from: matter },
  ),
}
