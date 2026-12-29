import { materialBezierPath, scatterMaterialStrokes, paintMaterialMask } from './painting'
import { imageMaskField } from './image-mask'
import { maskPoint, maskDimension, maskValues } from './image-channel'
import { z } from 'zod'
import { field as f } from './field'
import { color, surface } from './surface'
import { point } from './point'
import { patternPoint, patternDistance, patternProjection, patternTwist } from './patterns'
import { materialFunction as declare, materialRef as ref, materialName as name } from './source'
import { vocabulary, scalar, distance, rgb, location, matter, link, entry } from './palette'
import type { Field, Point } from './node'

const { functions, palette, add } = vocabulary()
const as = name,
  n = z.number(),
  ratio = n.min(0).max(1),
  size = n.min(1e-5).max(1e5)
const seed = z.int().min(0).max(1e6),
  xy = z.tuple([n, n]),
  triple = z.tuple([ratio, ratio, ratio])
const value = { value: scalar },
  where = { at: location },
  here = { as, at: ref.optional() }
const from = { from: scalar }
const by = z.strictObject({ ...here, seed, sizeM: size })
const defaults = { seed: 7, sizeM: 0.08 }

add(
  'number@1',
  entry('수학', '상수', '공유할 스칼라 값을 만듭니다.', { value: 0.5 }),
  declare(z.strictObject({ as, value: n }), value, (o) => ({ value: f.constant(o.value) })),
)
add(
  'power@1',
  entry('수학', '거듭제곱', '양의 입력에 지수를 적용합니다.', { from: link, exponent: 2 }, from),
  declare(z.strictObject({ as, from: ref, exponent: n.min(0).max(32) }), value, (o, read) => ({
    value: f.power(read(o.from, 'field', 'ratio'), o.exponent),
  })),
)
add(
  'remap@1',
  entry(
    '수학',
    '범위 변환',
    '시작과 끝 값을 다른 범위로 옮깁니다.',
    { from: link, source: [-1, 1], target: [0, 1] },
    from,
  ),
  declare(z.strictObject({ as, from: ref, source: xy, target: xy }), value, (o, read) => ({
    value: f.remap(read(o.from, 'field', 'ratio'), o.source, o.target),
  })),
)
add(
  'curve@1',
  entry(
    '색과 명암',
    '커브',
    '가로 좌표가 증가하는 점을 부드럽게 잇습니다.',
    {
      from: link,
      points: [
        [0, 0],
        [0.5, 0.7],
        [1, 1],
      ],
    },
    from,
  ),
  declare(z.strictObject({ as, from: ref, points: z.array(xy).min(2).max(64) }), value, (o, read) => ({
    value: f.curve(read(o.from, 'field', 'ratio'), o.points),
  })),
)
add(
  'levels@1',
  entry(
    '색과 명암',
    '레벨',
    '암부, 명부, 중간 감마를 조절합니다.',
    { from: link, black: 0.1, white: 0.9, gamma: 1 },
    from,
  ),
  declare(
    z.strictObject({ as, from: ref, black: n, white: n, gamma: n.min(0.05).max(20) }),
    value,
    (o, read) => ({
      value: f.power(f.remap(read(o.from, 'field', 'ratio'), [o.black, o.white]), 1 / o.gamma),
    }),
  ),
)
add(
  'blend@1',
  entry(
    '혼합',
    '마스크 혼합',
    '두 필드를 곱하기, 스크린, 오버레이 또는 알파로 혼합합니다.',
    { base: link, top: link, mode: 'screen', opacity: 1 },
    { base: scalar, top: scalar, opacity: scalar },
  ),
  declare(
    z.strictObject({
      as,
      base: ref,
      top: ref,
      mode: z.enum(['multiply', 'screen', 'overlay', 'alpha']),
      opacity: z.union([ratio, ref]),
    }),
    value,
    (o, read) => {
      const a = f.clamp(read(o.base, 'field', 'ratio')),
        b = f.clamp(read(o.top, 'field', 'ratio'))
      const product = f.multiply(a, b),
        opposite = f.multiply(f.invert(a), f.invert(b))
      const mixed =
        o.mode === 'alpha'
          ? b
          : o.mode === 'multiply'
            ? product
            : o.mode === 'screen'
              ? f.invert(opposite)
              : f.mix(
                  f.multiply(product, 2),
                  f.invert(f.multiply(opposite, 2)),
                  f.smooth(a, 0.499999, 0.500001),
                )
      return {
        value: f.mix(
          a,
          mixed,
          typeof o.opacity === 'number' ? o.opacity : f.clamp(read(o.opacity, 'field', 'ratio')),
        ),
      }
    },
  ),
)
add(
  'gradient@1',
  entry(
    '색과 명암',
    '그라디언트 맵',
    '여러 선형 RGB 색을 마스크 위치에 배치합니다.',
    {
      from: link,
      stops: [
        [0, [0.08, 0.025, 0.01]],
        [0.5, [0.45, 0.19, 0.09]],
        [1, [0.74, 0.58, 0.4]],
      ],
    },
    from,
  ),
  declare(
    z.strictObject({
      as,
      from: ref,
      stops: z
        .array(z.tuple([n, triple]))
        .min(2)
        .max(64),
    }),
    { value: rgb },
    (o, read) => ({ value: color.ramp(read(o.from, 'field', 'ratio'), o.stops) }),
  ),
)
add(
  'balance@1',
  entry(
    '색과 명암',
    '색 균형',
    '선형 RGB 채널별로 색의 강도를 조절합니다.',
    { from: link, gain: [1, 0.9, 0.8] },
    { from: rgb },
  ),
  declare(
    z.strictObject({
      as,
      from: ref,
      gain: z.tuple([n.nonnegative(), n.nonnegative(), n.nonnegative()]),
    }),
    { value: rgb },
    (o, read) => ({ value: color.multiply(read(o.from, 'color', 'linear'), o.gain) }),
  ),
)
add(
  'channels@1',
  entry(
    '기초 표면',
    '채널 분리',
    '표면에서 색상과 재사용할 마스크를 꺼냅니다.',
    { from: link },
    { from: matter },
  ),
  declare(
    z.strictObject({ as, from: ref }),
    {
      color: rgb,
      roughness: scalar,
      metallic: scalar,
      relief: scalar,
      occlusion: scalar,
      wetness: scalar,
    },
    (o, read) => {
      const s = read(o.from, 'surface')
      return {
        color: surface.color(s),
        roughness: surface.roughness(s),
        metallic: surface.metallic(s),
        relief: surface.relief(s),
        occlusion: surface.occlusion(s),
        wetness: surface.wetness(s),
      }
    },
  ),
)
add(
  'mixColor@1',
  entry(
    '색과 명암',
    '색 합성',
    '마스크로 두 색을 혼합합니다.',
    { dark: link, light: [0.72, 0.64, 0.51], mask: link },
    { dark: rgb, light: rgb, mask: scalar },
  ),
  declare(
    z.strictObject({ as, dark: z.union([triple, ref]), light: z.union([triple, ref]), mask: ref }),
    { value: rgb },
    (o, read) => ({
      value: color.mix(
        Array.isArray(o.dark) ? o.dark : read(o.dark, 'color', 'linear'),
        Array.isArray(o.light) ? o.light : read(o.light, 'color', 'linear'),
        read(o.mask, 'field', 'ratio'),
      ),
    }),
  ),
)
add(
  'fractal@1',
  entry(
    '노이즈',
    '프랙털',
    'FBM, 능선, 둥근 주름을 옥타브별로 누적합니다.',
    { ...defaults, basis: 'gradient', mode: 'ridged', octaves: 4, gain: 0.5, lacunarity: 2 },
    where,
  ),
  declare(
    by.extend({
      basis: z.enum(['gradient', 'simplex', 'value']),
      mode: z.enum(['fbm', 'ridged', 'billow']),
      octaves: z.int().min(1).max(16),
      gain: ratio,
      lacunarity: n.min(1.1).max(8),
    }),
    value,
    (o, read) => ({
      value: f[o.mode]({
        at: o.at && read(o.at, 'point', 'm'),
        size: o.sizeM,
        seed: o.seed,
        basis: o.basis,
        octaves: o.octaves,
        gain: o.gain,
        lacunarity: o.lacunarity,
      }),
    }),
  ),
)
add(
  'gabor@1',
  entry(
    '노이즈',
    '가보르',
    '가우스 창 안에서 방향성 파동을 무작위 위상으로 합성합니다.',
    { ...defaults, frequency: 5, angle: 0, falloff: 5 },
    where,
  ),
  declare(
    by.extend({ frequency: n.min(0.1).max(128), angle: n, falloff: n.min(1).max(24) }),
    value,
    (o, read) => {
      const at = o.at && read(o.at, 'point', 'm')
      // Sum independent sparse kernels. The edge window prevents jumps where the nearest centre switches.
      const kernels = [0, 1, 2].map((i) => {
        const c = f.cells({ size: o.sizeM, at, seed: (o.seed + i) % 1000001 })
        const window = f.smooth(c.edge, 0, 0.15)
        const carrier = f.waves({
          at,
          direction: [Math.cos(o.angle), Math.sin(o.angle), 0],
          length: o.sizeM / o.frequency,
          shift: c.random(),
        })
        const radial = f.multiply(c.distance, c.distance)
        // (1+x/16)^-16 approximates exp(-x) and preserves the analytic gradient.
        return f.multiply(window, f.power(f.add(1, f.multiply(radial, o.falloff / 16)), -16), carrier)
      })
      return { value: f.multiply(1 / Math.sqrt(3), ...kernels) }
    },
  ),
)
add(
  'project@1',
  entry(
    '좌표',
    '극·원통·구 좌표',
    '둘레를 지정하고 XY 극좌표 또는 Y축을 중심으로 펼칩니다.',
    { mode: 'polar', circumferenceM: 1 },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      mode: z.enum(['polar', 'cylindrical', 'spherical']),
      circumferenceM: size,
    }),
    { value: location },
    (o, read) => ({
      value: patternProjection(
        o.at ? read(o.at, 'point', 'm') : point.world(),
        o.mode,
        o.circumferenceM,
      ),
    }),
  ),
)
add(
  'transform@1',
  entry(
    '좌표',
    '변환',
    'XY 크기, 회전(라디안), 평행 이동을 차례로 적용합니다.',
    { scale: [1, 1], angle: 0, offsetM: [0, 0] },
    where,
  ),
  declare(
    z.strictObject({ ...here, scale: xy, angle: n, offsetM: xy }),
    { value: location },
    (o, read) => {
      const [x, y] = o.scale,
        s = Math.sin(o.angle),
        c = Math.cos(o.angle)
      return {
        value: patternPoint.affine(
          o.at ? read(o.at, 'point', 'm') : point.world(),
          [x * c, -y * s, x * s, y * c],
          o.offsetM,
        ),
      }
    },
  ),
)
add(
  'twist@1',
  entry('좌표', '비틀기', '반지름에 비례해 XY 좌표를 회전합니다.', { turnsPerM: 0.5 }, where),
  declare(z.strictObject({ ...here, turnsPerM: n }), { value: location }, (o, read) => ({
    value: patternTwist(o.at ? read(o.at, 'point', 'm') : point.world(), o.turnsPerM),
  })),
)
add(
  'repeat@1',
  entry('좌표', '반복', '지정 폭과 높이마다 원점을 반복합니다.', { periodM: [0.25, 0.25] }, where),
  declare(
    z.strictObject({ ...here, periodM: z.tuple([size, size]) }),
    { value: location },
    (o, read) => ({
      value: patternPoint.repeat(o.at ? read(o.at, 'point', 'm') : point.world(), o.periodM),
    }),
  ),
)
add(
  'axis@1',
  entry('좌표', '축 읽기', '선택한 축의 좌표를 기준 길이로 나눕니다.', { axis: 'y', scaleM: 1 }, where),
  declare(
    z.strictObject({ ...here, axis: z.enum(['x', 'y', 'z']), scaleM: size }),
    value,
    (o, read) => ({ value: f.divide(f.coordinate(o.axis, o.at && read(o.at, 'point', 'm')), o.scaleM) }),
  ),
)

export const brickDefaults = {
  widthM: 0.23,
  heightM: 0.075,
  mortarM: 0.006,
  bevelM: 0.004,
  chipM: 0.0015,
  shift: 0.5,
  depthM: 0.006,
  roughness: 0.84,
  clayDark: '#763929',
  clayLight: '#c9794a',
  mortarColor: '#baa789',
}
const { depthM, roughness, clayDark, clayLight, mortarColor, ...block } = brickDefaults
const dims = z.strictObject({
  ...here,
  seed,
  widthM: size.default(block.widthM),
  heightM: size.default(block.heightM),
  mortarM: n.nonnegative().default(block.mortarM),
  bevelM: size.default(block.bevelM),
  chipM: n.min(0).max(1e5).default(block.chipM),
  shift: ratio.default(block.shift),
})
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
function brickPattern(o: z.output<typeof dims>, at?: Point) {
  const blocks = f.tiles({ at, size: [o.widthM, o.heightM], plane: 'xy', shift: o.shift, seed: o.seed })
  const edge = blocks.edge
  const chipped = f.add(
    edge,
    f.multiply(o.chipM, f.noise({ at, size: Math.max(0.00001, o.chipM * 2), seed: o.seed })),
  )
  const brick = f.smooth(chipped, o.mortarM / 2, o.mortarM / 2 + o.bevelM)
  return { brick, mortar: f.invert(brick), cellId: blocks.random(), edge }
}
add(
  'brickPattern@1',
  entry(
    '패턴',
    '벽돌 분할',
    '줄눈 폭과 단차를 정하고 벽돌, 모르타르, 셀별 난수, 가장자리 거리를 꺼냅니다.',
    { seed: 7, ...block },
    where,
  ),
  declare(dims, { brick: scalar, mortar: scalar, cellId: scalar, edge: distance }, (o, read) =>
    brickPattern(o, o.at && read(o.at, 'point', 'm')),
  ),
)
add(
  'brick@1',
  entry(
    '건축',
    '벽돌',
    '줄눈을 깔고 셀마다 다른 점토 색을 올립니다.',
    { seed: 7, ...brickDefaults },
    where,
  ),
  declare(
    dims.extend({
      depthM: n.min(0).max(1000).default(depthM),
      roughness: ratio.default(roughness),
      clayDark: hex.default(clayDark),
      clayLight: hex.default(clayLight),
      mortarColor: hex.default(mortarColor),
    }),
    { value: matter },
    (o, read) => {
      const { brick, cellId } = brickPattern(o, o.at && read(o.at, 'point', 'm'))
      return {
        value: surface.of({
          color: color.mix(
            color.hex(o.mortarColor),
            color.mix(color.hex(o.clayDark), color.hex(o.clayLight), cellId),
            brick,
          ),
          roughness: o.roughness,
          relief: brick,
          depth: o.depthM,
          occlusion: f.remap(brick, [0, 1], [0.65, 1]),
        }),
      }
    },
  ),
)

add(
  'tilePattern@1',
  entry(
    '패턴',
    '타일',
    '직사각형 타일과 이음새를 분리합니다.',
    { widthM: 0.12, heightM: 0.12, gapM: 0.003, plane: 'xy', seed: 7 },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      widthM: size,
      heightM: size,
      gapM: size,
      plane: z.enum(['xy', 'xz', 'zy']),
      seed,
    }),
    { tile: scalar, cellId: scalar, edge: distance },
    (o, read) => {
      const t = f.tiles({
        at: o.at && read(o.at, 'point', 'm'),
        size: [o.widthM, o.heightM],
        plane: o.plane,
        seed: o.seed,
      })
      return { tile: f.smooth(t.edge, 0, o.gapM), cellId: t.random(), edge: t.edge }
    },
  ),
)
add(
  'checker@1',
  entry('패턴', '체커', '가로세로 두 파동의 부호로 격자를 나눕니다.', { sizeM: 0.1 }, where),
  declare(z.strictObject({ ...here, sizeM: size }), value, (o, read) => {
    const at = o.at && read(o.at, 'point', 'm')
    const wave = (x: number) => f.waves({ at, length: o.sizeM * 2, direction: [x, 1 - x, 0] })
    return { value: f.smooth(f.multiply(wave(0), wave(1)), -0.001, 0.001) }
  }),
)
add(
  'stripes@1',
  entry(
    '패턴',
    '줄무늬',
    '각도와 폭을 조절하고 각 줄의 난수를 가져옵니다.',
    { ...defaults, angle: 0, share: 0.5 },
    where,
  ),
  declare(by.extend({ angle: n, share: ratio }), { mask: scalar, lineId: scalar }, (o, read) => {
    const t = f.stripes({
      at: o.at && read(o.at, 'point', 'm'),
      spacing: o.sizeM,
      direction: [Math.cos(o.angle), Math.sin(o.angle), 0],
      seed: o.seed,
    })
    return {
      mask: f.smooth(
        f.absolute(t.distance),
        o.sizeM * (o.share / 2 + 0.001),
        o.sizeM * (o.share / 2 - 0.001),
      ),
      lineId: t.random(),
    }
  }),
)

const signed = { signed: distance, mask: scalar }
const shape = (v: Field) => ({ signed: v, mask: patternDistance.inside(patternDistance.signOnly(v)) })
add(
  'shape@1',
  entry(
    '도형',
    '거리 도형',
    '원, 직사각형, 육각형 또는 캡슐의 부호 있는 거리와 내부 마스크를 만듭니다.',
    { shape: 'circle', centerM: [0, 0], widthM: 0.1, heightM: 0.1 },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      shape: z.enum(['circle', 'box', 'hexagon', 'capsule']),
      centerM: xy,
      widthM: size,
      heightM: size,
    }),
    signed,
    (o, read) => {
      const at = o.at && read(o.at, 'point', 'm'),
        [x, y] = o.centerM,
        w = o.widthM / 2,
        h = o.heightM / 2
      if (o.shape === 'circle') return shape(patternDistance.circle(w, o.centerM, at).field)
      if (o.shape === 'box') return shape(patternDistance.box([w, h], o.centerM, at).field)
      if (o.shape === 'capsule')
        return shape(patternDistance.capsule([x - w, y], [x + w, y], h, at).field)
      return shape(
        patternDistance.polygon(
          [
            [x + w, y],
            [x + w / 2, y + h],
            [x - w / 2, y + h],
            [x - w, y],
            [x - w / 2, y - h],
            [x + w / 2, y - h],
          ],
          at,
        ).field,
      )
    },
  ),
)
add(
  'boolean@1',
  entry(
    '도형',
    '거리 합성',
    '합집합, 교집합, 차집합 또는 부드러운 합집합을 구합니다.',
    { a: link, b: link, operation: 'union', smoothM: 0.005 },
    { a: distance, b: distance },
  ),
  declare(
    z.strictObject({
      as,
      a: ref,
      b: ref,
      operation: z.enum(['union', 'intersection', 'difference', 'smoothUnion']),
      smoothM: size,
    }),
    signed,
    (o, read) => {
      const a = read(o.a, 'field', 'm'),
        b = read(o.b, 'field', 'm')
      return shape(
        o.operation === 'smoothUnion'
          ? f.smoothMinimum(a, b, o.smoothM)
          : patternDistance[o.operation](patternDistance.signOnly(a), patternDistance.signOnly(b)).field,
      )
    },
  ),
)
add(
  'path@1',
  entry(
    '드로잉',
    '경로',
    'XY 좌표의 꺾은선에 둥근 끝과 일정한 두께를 줍니다.',
    {
      pointsM: [
        [-0.1, 0],
        [0, 0.05],
        [0.1, 0],
      ],
      widthM: 0.01,
    },
    where,
  ),
  declare(
    z.strictObject({ ...here, pointsM: z.array(xy).min(2).max(128), widthM: size }),
    signed,
    (o, read) => {
      const at = o.at && read(o.at, 'point', 'm')
      const segments = o.pointsM
        .slice(1)
        .map((b, i) => patternDistance.capsule(o.pointsM[i], b, o.widthM / 2, at).field)
      return shape(f.minimum(segments[0], ...segments.slice(1)))
    },
  ),
)
add(
  'scatter@1',
  entry(
    '분포',
    '흩뿌리기',
    '셀 중심의 흔들림, 밀도, 반지름을 정해 무작위 점을 뿌립니다.',
    { ...defaults, jitter: 0.8, density: 0.65, radius: 0.25 },
    { ...where, density: scalar },
  ),
  declare(
    by.extend({ jitter: ratio, density: z.union([ratio, ref]), radius: ratio }),
    { mask: scalar, cellId: scalar, distance: scalar },
    (o, read) => {
      const c = f.cells({
        at: o.at && read(o.at, 'point', 'm'),
        size: o.sizeM,
        jitter: o.jitter,
        seed: o.seed,
      })
      const density = typeof o.density === 'number' ? o.density : read(o.density, 'field', 'ratio')
      const show = f.smooth(f.subtract(density, c.random(1)), 0, 0.001)
      return {
        mask: f.multiply(show, f.smooth(c.distance, o.radius + 0.01, o.radius)),
        cellId: c.random(),
        distance: c.distance,
      }
    },
  ),
)

add(
  'weavePattern@1',
  entry(
    '패턴',
    '직조 분할',
    '날실과 씨실의 교차, 가닥별 높이, 위아래 마스크를 따로 출력합니다.',
    { sizeM: 0.008, seed: 7, lift: 0.25 },
    where,
  ),
  declare(
    by.extend({ lift: ratio }),
    { warp: scalar, weft: scalar, over: scalar, relief: scalar },
    (o, read) => {
      const at = o.at && read(o.at, 'point', 'm')
      const wave = (x: number, k: number) =>
        f.waves({
          direction: [x, 1 - x, 0],
          at,
          length: o.sizeM * k,
          shift:
            k === 2
              ? 0.125
              : f.multiply(0.04, f.noise({ size: o.sizeM * 3, seed: (o.seed + x) % 1000001, at })),
        })
      const lift = f.multiply(o.lift, wave(1, 2), wave(0, 2))
      const warp = f.add(wave(1, 1), lift),
        weft = f.subtract(wave(0, 1), lift)
      const range = [-1 - o.lift, 1 + o.lift] as const
      return {
        warp: f.remap(warp, range),
        weft: f.remap(weft, range),
        over: f.smooth(f.subtract(warp, weft), -0.12, 0.12),
        relief: f.remap(f.maximum(warp, weft), range),
      }
    },
  ),
)
add(
  'hexagon@1',
  entry(
    '패턴',
    '벌집 타일',
    '서로 엇갈린 두 격자로 육각형 타일을 채웁니다.',
    { sizeM: 0.09, gap: 0.06 },
    where,
  ),
  declare(z.strictObject({ ...here, sizeM: size.max(50000), gap: ratio }), value, (o, read) => {
    const at = o.at ? read(o.at, 'point', 'm') : point.world()
    const w = o.sizeM,
      h = w * Math.sqrt(3)
    const metric = (p: Point) => {
      const q = patternPoint.repeat(p, [w, h]),
        x = f.absolute(f.coordinate('x', q)),
        y = f.absolute(f.coordinate('y', q))
      return f.maximum(x, f.add(f.multiply(x, 0.5), f.multiply(y, Math.sqrt(3) / 2)))
    }
    const nearest = f.minimum(metric(at), metric(patternPoint.translate(at, [w / 2, h / 2])))
    const limit = (w * (1 - o.gap)) / 2
    return { value: f.smooth(nearest, limit + w * 0.002, limit - w * 0.002) }
  }),
)
add(
  'tileSampler@1',
  entry(
    '드로잉',
    '타일 샘플러',
    '셀마다 좌표를 중앙으로 되돌리고 시드로 도장의 위치와 크기를 흔듭니다. point를 도형이나 이미지 마스크의 at에 연결합니다.',
    { seed: 7, widthM: 0.16, heightM: 0.16, jitter: 0.15, variation: 0.12 },
    where,
  ),
  declare(
    z.strictObject({ ...here, seed, widthM: size, heightM: size, jitter: ratio, variation: ratio }),
    { point: location, cellId: scalar },
    (o, read) => {
      const at = o.at ? read(o.at, 'point', 'm') : point.world()
      const w = o.widthM,
        h = o.heightM
      const sample = patternPoint.repeat(at, [w, h])
      const cells = f.tiles({
        at: patternPoint.translate(at, [w / 2, h / 2]),
        size: [w, h],
        plane: 'xy',
        seed: o.seed,
      })
      const variation = f.multiply(f.subtract(cells.random(2), 0.5), o.variation)
      const d = (axis: 'x' | 'y', size: number, salt: number) =>
        f.add(
          f.multiply(f.coordinate(axis, sample), variation),
          f.multiply(f.subtract(cells.random(salt), 0.5), size * o.jitter),
        )
      return { point: point.warp(sample, [d('x', w, 0), d('y', h, 1), 0]), cellId: cells.random(3) }
    },
  ),
)

const extent = z.tuple([size, size])
add(
  'bezier@1',
  entry(
    '드로잉',
    '베지에 곡선',
    '정규화한 제어점 4개를 잇는 베지에 곡선에 브러시를 적용합니다.',
    {
      points: [
        [0.1, 0.7],
        [0.3, 0],
        [0.7, 1],
        [0.9, 0.3],
      ],
      radius: 0.045,
      hardness: 0.65,
      extentM: [1, 1],
    },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      points: z.tuple([maskPoint, maskPoint, maskPoint, maskPoint]),
      radius: ratio.positive(),
      hardness: ratio,
      extentM: extent,
    }),
    value,
    (o, read) => {
      const data = paintMaterialMask(64, 64, [
        { points: materialBezierPath(o.points), radius: o.radius, hardness: o.hardness, value: 1 },
      ])
      return {
        value: imageMaskField(64, 64, data, {
          at: o.at && read(o.at, 'point', 'm'),
          extentM: o.extentM,
        }),
      }
    },
  ),
)
add(
  'splatter@1',
  entry(
    '분포',
    '포아송 분포',
    '최소 간격에 맞춰 원형 도장을 뿌립니다. 간격이 0이면 독립 난수로 배치합니다.',
    {
      seed: 7,
      count: 53,
      spacing: 0.09,
      minRadius: 0.015,
      maxRadius: 0.059,
      repeat: true,
      extentM: [1, 1],
    },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      seed,
      count: z.int().min(0).max(1024),
      spacing: ratio,
      minRadius: ratio.positive(),
      maxRadius: ratio.positive(),
      repeat: z.boolean(),
      extentM: extent,
    }),
    value,
    (o, read) => {
      const strokes = scatterMaterialStrokes({
        seed: o.seed,
        count: o.count,
        spacing: o.spacing,
        repeat: o.repeat,
        radius: [o.minRadius, o.maxRadius],
      })
      const data = paintMaterialMask(64, 64, strokes)
      return {
        value: imageMaskField(64, 64, data, {
          at: o.at && read(o.at, 'point', 'm'),
          extentM: o.extentM,
          edge: o.repeat ? 'repeat' : 'clamp',
        }),
      }
    },
  ),
)
add(
  'stamp@1',
  entry(
    '드로잉',
    '이미지 도장',
    '가져온 흑백 도장을 중심 위치와 각도에 맞춰 한 번 찍습니다. 타일 샘플러와 연결하면 셀마다 반복됩니다.',
    {
      width: 5,
      height: 5,
      values: [0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0],
      centerM: [0, 0],
      extentM: [0.1, 0.1],
      angle: 0,
    },
    where,
  ),
  declare(
    z.strictObject({
      ...here,
      width: maskDimension,
      height: maskDimension,
      values: maskValues,
      centerM: xy,
      extentM: extent,
      angle: n,
    }),
    value,
    (o, read) => {
      const at = o.at ? read(o.at, 'point', 'm') : point.world()
      const chart = patternPoint.rotate(
        patternPoint.translate(at, [-o.centerM[0], -o.centerM[1]]),
        -o.angle,
      )
      const image = imageMaskField(o.width, o.height, o.values, {
        at: chart,
        extentM: o.extentM,
        mapping: 'xy',
      })
      const [w, h] = o.extentM
      const limits = patternDistance.inside(patternDistance.box([w / 2, h / 2], [0, 0], chart))
      return { value: f.multiply(image, limits) }
    },
  ),
)
export const operators = { functions, palette }
