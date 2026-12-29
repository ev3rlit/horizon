import { z } from 'zod'
import { field as f } from './field'
import { point } from './point'
import { color, layer, surface } from './surface'
import { materialFunction as declare, materialName as name, materialRef as ref } from './source'
import { entry, link, location, matter, scalar, vocabulary } from './palette'
import type { Field, FieldLike, Point, Surface } from './node'

export const collection = vocabulary()
const { add } = collection
const ratio = z.number().min(0).max(1),
  size = z.number().min(0.00001).max(1000)
const seed = z.int().min(0).max(999900),
  hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const ports = { value: matter, mask: scalar }
const mm = (v: number) => Math.max(v, 1e-5)
const tone = (a: Field) => f.remap(a, [-0.65, 0.65])
const hollow = (a: Field) => f.smooth(a, 0.68, 0.12)
const peak = (a: Field) => f.smooth(a, 0.32, 0.84)

/** Shared field constructors are intentionally independent of the coating or substrate. */
function patterns(at: Point, size: number, seed: number, base: Surface, width: number) {
  const scale = (k: number) => mm(size * k)
  const clouds = (k = 1, salt = 0, p = at) =>
    f.fbm({ at: p, size: scale(k), seed: seed + salt, octaves: 4 })
  const cells = (k = 1, salt = 0, p = at) => f.cells({ at: p, size: scale(k), seed: seed + salt })
  const warp = (k = 0.09) =>
    point.warp(at, [f.multiply(size * k, clouds(0.45, 1)), f.multiply(size * k, clouds(0.45, 2)), 0])
  const lines = (vertical: boolean, k = 1, shift: FieldLike = 0) =>
    f.waves({ at, direction: vertical ? [1, 0, 0] : [0, 1, 0], length: scale(k), shift })
  const streak = (factor: number, vertical = false) =>
    clouds(1, 3, point.stretch(at, vertical ? [1, factor, 1] : [factor, 1, 1]))
  const fissure = (k = 1, salt = 0, p = warp()) => {
    const edge = cells(k, salt, p).edge
    return f.smooth(edge, width / scale(k), 0)
  }
  const low = hollow(surface.relief(base)),
    high = peak(surface.relief(base))
  const fiber = () => f.smooth(streak(0.035), 0, 0.45)
  const drop = (k = 1) => f.smooth(cells(k).distance, 0.5, 0.16)
  const radial = (p: Point = at) => {
    const x = f.coordinate('x', p),
      y = f.coordinate('y', p)
    return f.power(f.add(f.multiply(x, x), f.multiply(y, y)), 0.5)
  }
  return {
    at,
    size,
    seed,
    width,
    clouds,
    cells,
    warp,
    lines,
    streak,
    fissure,
    low,
    high,
    fiber,
    drop,
    radial,
    base,
  }
}

type Fields = ReturnType<typeof patterns>
type Effect = {
  category: string
  id: string
  label: string
  description: string
  sizeM: number
  depthM: number
  color: string
  roughness: number
  distribution: (p: Fields) => Field
  widthM?: number
  amount?: number
  metallic?: number
  profile?: 'recess' | 'deposit' | 'paint' | 'metal' | 'wet'
}

function effect(config: Effect) {
  const {
    category,
    id,
    label,
    description,
    sizeM,
    depthM,
    color: swatch,
    roughness,
    widthM,
    profile = 'deposit',
    amount = 0.85,
  } = config
  const defaults = {
    from: link,
    seed: 7,
    amount,
    sizeM,
    ...(widthM !== undefined ? { widthM } : {}),
    ...(profile === 'wet'
      ? {}
      : { color: swatch, roughness, ...(profile === 'paint' || profile === 'metal' ? {} : { depthM }) }),
  }
  const schema = z.strictObject({
    as: name,
    from: ref,
    at: ref.optional(),
    mask: ref.optional(),
    seed: seed.default(7),
    amount: z.union([ratio, ref]).default(amount),
    sizeM: size.default(sizeM),
    ...(widthM !== undefined ? { widthM: size.default(widthM) } : {}),
    ...(profile === 'wet'
      ? {}
      : {
          color: hex.default(swatch),
          roughness: ratio.default(roughness),
          ...(profile === 'paint' || profile === 'metal'
            ? {}
            : { depthM: z.number().min(0).max(100).default(depthM) }),
        }),
  })
  add(
    id + '@1',
    entry(category, label, description, defaults, {
      from: matter,
      at: location,
      mask: scalar,
      amount: scalar,
    }),
    declare(schema, ports, (o, read) => {
      const base = read(o.from, 'surface'),
        at = o.at ? read(o.at, 'point', 'm') : point.world()
      const p = patterns(
        at,
        o.sizeM,
        o.seed,
        base,
        typeof o.widthM === 'number' ? o.widthM : o.sizeM * 0.05,
      )
      const shape = config.distribution(p)
      const amplitude = typeof o.amount === 'number' ? o.amount : read(o.amount, 'field', 'ratio')
      const mask = f.clamp(
        f.multiply(shape, amplitude, ...(o.mask ? [read(o.mask, 'field', 'ratio')] : [])),
      )
      if (profile === 'wet') return { value: surface.wet(base, mask), mask }
      const tint = color.hex(typeof o.color === 'string' ? o.color : swatch),
        finish = typeof o.roughness === 'number' ? o.roughness : roughness
      if (profile === 'paint' || profile === 'metal')
        return {
          mask,
          value: surface.with(base, {
            color: color.mix(surface.color(base), tint, mask),
            roughness: f.mix(surface.roughness(base), finish, mask),
            ...(profile === 'metal'
              ? { metallic: f.mix(surface.metallic(base), config.metallic ?? 1, mask) }
              : {}),
          }),
        }
      const recess = profile === 'recess'
      const grain = tone(p.clouds(0.13, 11))
      const relief = recess ? f.multiply(f.invert(mask), 0.25) : f.mix(0.42, 1, grain)
      const depth = typeof o.depthM === 'number' ? o.depthM : depthM
      const top = surface.of({
        color: color.scale(tint, f.mix(0.66, 1, grain)),
        roughness: finish,
        metallic: config.metallic ?? 0,
        relief,
        depth,
        occlusion: recess ? f.invert(f.multiply(mask, 0.55)) : 1,
      })
      const value = surface.layers(
        base,
        layer(top, mask, { softness: 1, follow: recess ? 0 : 0.92, rise: recess ? 0 : depth * 0.4 }),
      )
      return { value, mask }
    }),
  )
}

effect({
  category: '균열',
  id: 'crack',
  label: '균열',
  description: '왜곡된 셀 경계에 가느다란 틈을 팝니다.',
  sizeM: 0.16,
  widthM: 0.0025,
  depthM: 0.002,
  color: '#281913',
  roughness: 0.98,
  profile: 'recess',
  distribution: (p) => p.fissure(),
})
effect({
  category: '균열',
  id: 'fracture',
  label: '파단',
  description: '큰 파단 주위로 잔가지 균열이 퍼집니다.',
  sizeM: 0.24,
  widthM: 0.004,
  depthM: 0.006,
  color: '#312921',
  roughness: 0.95,
  profile: 'recess',
  distribution: (p) =>
    f.maximum(p.fissure(1, 0, p.at), f.multiply(p.fissure(0.25, 2), f.smooth(p.cells().edge, 0.14, 0))),
})
effect({
  category: '균열',
  id: 'chipping',
  label: '모서리 깨짐',
  description: '돌출된 부분을 셀 조각 단위로 깎습니다.',
  sizeM: 0.02,
  depthM: 0.003,
  color: '#705740',
  roughness: 0.91,
  profile: 'recess',
  distribution: (p) => f.multiply(p.high, p.drop(), f.smooth(p.cells().random(1), 0.24, 0.5)),
})
effect({
  category: '균열',
  id: 'peeling',
  label: '도막 벗겨짐',
  description: '벗겨진 도막의 가장자리를 잔결로 분리합니다.',
  sizeM: 0.09,
  depthM: 0.001,
  color: '#ac967d',
  roughness: 0.76,
  profile: 'recess',
  distribution: (p) => f.smooth(f.add(p.clouds(), f.multiply(p.clouds(0.08, 5), 0.22)), 0.07, 0.14),
})
effect({
  category: '식생',
  id: 'moss',
  label: '이끼',
  description: '홈에 이끼가 자라고 거친 섬유가 솟습니다. 마스크를 연결해 서식지를 제한합니다.',
  sizeM: 0.11,
  depthM: 0.003,
  color: '#617238',
  roughness: 0.94,
  amount: 0.9,
  distribution: (p) =>
    f.smooth(
      f.add(p.clouds(), f.multiply(p.low, 0.38), f.multiply(p.clouds(0.18, 2), 0.3)),
      -0.24,
      0.24,
    ),
})
effect({
  category: '식생',
  id: 'lichen',
  label: '지의류',
  description: '세포 모양의 반점에 밝은 테두리가 생깁니다.',
  sizeM: 0.044,
  depthM: 0.0007,
  color: '#b1b579',
  roughness: 0.94,
  distribution: (p) => {
    const c = p.cells(1, 0, p.warp(0.05)),
      d = c.distance
    return f.multiply(
      f.smooth(c.random(), 0.32, 0.5),
      f.smooth(d, 0.53, 0.42),
      f.remap(d, [0, 0.42], [0.55, 1]),
    )
  },
})
effect({
  category: '식생',
  id: 'organicGrowth',
  label: '유기 성장',
  description: '습윤한 곳과 움푹 파인 곳에서 덩굴처럼 번집니다.',
  sizeM: 0.16,
  depthM: 0.001,
  color: '#6d7e38',
  roughness: 0.76,
  distribution: (p) =>
    f.smooth(
      f.add(
        f.multiply(p.low, 0.2),
        surface.wetness(p.base),
        f.ridged({ at: p.warp(), seed: p.seed, size: p.size }),
      ),
      0.84,
      1.03,
    ),
})

effect({
  category: '기초 표면',
  id: 'paint',
  label: '페인트',
  description: '바탕의 요철은 보존하며 안료와 붓결을 얹습니다.',
  sizeM: 0.018,
  depthM: 0,
  color: '#51688d',
  roughness: 0.42,
  profile: 'paint',
  distribution: (p) => f.remap(p.streak(0.12), [-0.8, 0.8], [0.7, 1]),
})
effect({
  category: '미세 표면',
  id: 'grain',
  label: '입자',
  description: '작은 결정을 서로 다른 높이로 분포시킵니다.',
  sizeM: 0.004,
  depthM: 0.00045,
  color: '#b69f80',
  roughness: 0.85,
  distribution: (p) => f.multiply(p.drop(), p.cells().random()),
})
effect({
  category: '미세 표면',
  id: 'pore',
  label: '기공',
  description: '셀 중심마다 다른 반지름의 구멍을 냅니다.',
  sizeM: 0.006,
  depthM: 0.0006,
  color: '#604c3e',
  roughness: 0.98,
  profile: 'recess',
  distribution: (p) => {
    const c = p.cells()
    return f.smooth(f.subtract(c.distance, f.multiply(c.random(), 0.35)), 0.08, 0)
  },
})
effect({
  category: '미세 표면',
  id: 'aggregate',
  label: '골재',
  description: '부서진 돌의 면을 바탕 위에 드러냅니다.',
  sizeM: 0.016,
  depthM: 0.0012,
  color: '#ada999',
  roughness: 0.64,
  distribution: (p) => {
    const c = p.cells()
    return f.multiply(f.smooth(c.edge, 0.02, 0.12), f.clamp(f.add(0.32, c.facet(2))))
  },
})
effect({
  category: '미세 표면',
  id: 'fiber',
  label: '미세 섬유',
  description: '가늘게 늘어난 실 섬유 사이에 틈을 남깁니다.',
  sizeM: 0.002,
  depthM: 0.00015,
  color: '#c8bca9',
  roughness: 0.79,
  distribution: (p) => f.multiply(p.fiber(), f.smooth(p.clouds(6, 4), -0.5, 0)),
})
effect({
  category: '미세 표면',
  id: 'microScratch',
  label: '미세 긁힘',
  description: '불연속 연마 자국을 금속 표면에 팝니다.',
  sizeM: 0.003,
  depthM: 0.00009,
  color: '#6e6c69',
  roughness: 0.51,
  metallic: 1,
  profile: 'recess',
  distribution: (p) =>
    f.multiply(f.smooth(p.streak(0.009), 0.32, 0.57), f.smooth(p.clouds(8, 5), -0.1, 0.15)),
})
effect({
  category: '노화',
  id: 'weathering',
  label: '풍화',
  description: '돌출부의 색을 바래게 하고 재질을 거칠게 만듭니다.',
  sizeM: 0.13,
  depthM: 0,
  color: '#a49a86',
  roughness: 0.94,
  profile: 'paint',
  distribution: (p) => f.mix(tone(p.clouds()), p.high, 0.55),
})
effect({
  category: '노화',
  id: 'aging',
  label: '오래된 표면',
  description: '시간에 따라 먼지와 반점이 골짜기에 모입니다.',
  sizeM: 0.21,
  depthM: 0,
  color: '#755a38',
  roughness: 0.82,
  profile: 'paint',
  distribution: (p) =>
    f.clamp(f.add(f.multiply(p.low, 0.45), f.multiply(p.drop(0.16), 0.33), tone(p.clouds()))),
})
effect({
  category: '노화',
  id: 'fading',
  label: '퇴색',
  description: '노출된 부분의 안료 색을 고르지 않게 바꿉니다.',
  sizeM: 0.36,
  depthM: 0,
  color: '#f3e8cf',
  roughness: 0.75,
  profile: 'paint',
  distribution: (p) => f.multiply(f.invert(p.low), f.remap(p.clouds(), [-0.6, 0.6], [0.15, 0.72])),
})
effect({
  category: '노화',
  id: 'oxidation',
  label: '산화',
  description: '산화 피막이 낮은 곳과 얼룩 주변에서 금속성을 줄입니다.',
  sizeM: 0.09,
  depthM: 0,
  color: '#657c69',
  roughness: 0.81,
  profile: 'metal',
  metallic: 0,
  distribution: (p) => f.smooth(f.add(p.clouds(), f.multiply(p.low, 0.24)), -0.2, 0.27),
})
effect({
  category: '금속',
  id: 'corrosion',
  label: '부식',
  description: '산화 얼룩 안에 군집 구멍을 팝니다.',
  sizeM: 0.038,
  depthM: 0.0013,
  color: '#75391e',
  roughness: 0.96,
  profile: 'recess',
  distribution: (p) => f.multiply(f.smooth(p.clouds(3.5), -0.12, 0.1), f.maximum(p.drop(0.4), p.drop())),
})
effect({
  category: '금속',
  id: 'brushing',
  label: '연마',
  description: '같은 방향의 미세 연마 홈이 반사 거칠기를 바꿉니다.',
  sizeM: 0.002,
  depthM: 0.00004,
  color: '#a9a9a4',
  roughness: 0.26,
  metallic: 1,
  distribution: (p) => f.remap(p.streak(0.015), [-0.6, 0.6], [0.48, 1]),
})
effect({
  category: '금속',
  id: 'anodizing',
  label: '양극 산화',
  description: '미세한 색 편차를 띤 양극 산화 피막을 금속에 입힙니다.',
  sizeM: 0.12,
  depthM: 0,
  color: '#3c6891',
  roughness: 0.34,
  profile: 'metal',
  metallic: 0.78,
  distribution: (p) => f.remap(p.clouds(), [-0.8, 0.8], [0.8, 1]),
})
effect({
  category: '오염',
  id: 'dust',
  label: '먼지',
  description: '작은 입자가 홈에 고르지 않게 쌓입니다.',
  sizeM: 0.019,
  depthM: 0.00008,
  color: '#c6b69a',
  roughness: 0.97,
  distribution: (p) => f.mix(p.low, tone(p.clouds()), 0.37),
})
effect({
  category: '오염',
  id: 'dirt',
  label: '때',
  description: '거칠고 낮은 면이 더 짙게 변합니다.',
  sizeM: 0.067,
  depthM: 0,
  color: '#59462d',
  roughness: 0.97,
  profile: 'paint',
  distribution: (p) =>
    f.multiply(f.maximum(p.low, surface.roughness(p.base)), f.smooth(p.clouds(), -0.1, 0.32)),
})
effect({
  category: '오염',
  id: 'stain',
  label: '얼룩',
  description: '마른 액체의 가장자리에 색소를 모읍니다.',
  sizeM: 0.18,
  depthM: 0,
  color: '#65442d',
  roughness: 0.61,
  profile: 'paint',
  distribution: (p) => {
    const n = p.clouds()
    return f.multiply(f.smooth(n, 0.04, 0.15), f.remap(n, [0.14, 0.4], [1, 0.24]))
  },
})
effect({
  category: '오염',
  id: 'mud',
  label: '진흙',
  description: '불규칙한 진흙 위에 튄 방울과 마른 틈을 남깁니다.',
  sizeM: 0.1,
  depthM: 0.004,
  color: '#654a31',
  roughness: 0.67,
  distribution: (p) =>
    f.multiply(
      f.maximum(f.smooth(p.clouds(), 0.02, 0.18), p.drop(0.17)),
      f.invert(f.multiply(p.fissure(0.65), 0.75)),
    ),
})
effect({
  category: '오염',
  id: 'fingerprint',
  label: '지문',
  description: '눌린 타원 안에 휘어진 융선을 만들고 광택을 바꿉니다.',
  sizeM: 0.012,
  depthM: 0,
  color: '#a5a299',
  roughness: 0.26,
  profile: 'paint',
  distribution: (p) => {
    const radius = p.radial(point.stretch(p.warp(0.045), [1.3, 0.86, 1]))
    return f.multiply(
      f.smooth(radius, p.size, p.size * 0.65),
      f.smooth(f.sine(f.multiply(radius, 18 / p.size)), -0.5, 0.25),
    )
  },
})
effect({
  category: '수분',
  id: 'wetness',
  label: '물기',
  description: '공극을 따라 부분적으로 적십니다.',
  profile: 'wet',
  sizeM: 0.18,
  depthM: 0,
  color: '#ffffff',
  roughness: 0,
  distribution: (p) => f.mix(p.low, tone(p.clouds()), 0.62),
})
effect({
  category: '수분',
  id: 'puddle',
  label: '웅덩이',
  description: '지형의 낮은 위치부터 물을 채웁니다.',
  profile: 'wet',
  sizeM: 0.38,
  depthM: 0,
  color: '#ffffff',
  roughness: 0,
  distribution: (p) => f.smooth(f.add(f.multiply(p.clouds(), 0.28), surface.relief(p.base)), 0.54, 0.36),
})
effect({
  category: '수분',
  id: 'waterFlow',
  label: '물 흐름',
  description: '벽을 따라 아래로 흐르는 물길을 냅니다.',
  profile: 'wet',
  sizeM: 0.028,
  depthM: 0,
  color: '#ffffff',
  roughness: 0,
  distribution: (p) =>
    f.multiply(
      f.smooth(p.streak(0.065, true), 0.02, 0.33),
      f.remap(f.coordinate('y', p.at), [-p.size * 14, p.size * 14], [0.5, 1]),
    ),
})
effect({
  category: '수분',
  id: 'drying',
  label: '건조',
  description: '건조 후 남은 물을 재구성합니다. 잔류량이 작을수록 홈에서만 젖어 있습니다.',
  profile: 'wet',
  sizeM: 0.2,
  depthM: 0,
  color: '#ffffff',
  roughness: 0,
  amount: 0.36,
  distribution: (p) => f.maximum(p.low, f.multiply(tone(p.clouds()), 0.52)),
})
effect({
  category: '기후',
  id: 'snow',
  label: '눈',
  description: '낮은 자리를 부드럽게 덮고 눈 결정의 결을 남깁니다.',
  sizeM: 0.1,
  depthM: 0.018,
  color: '#eef2fa',
  roughness: 0.89,
  distribution: (p) => f.smooth(f.add(f.multiply(p.low, 0.47), p.clouds()), -0.47, 0.12),
})
effect({
  category: '기후',
  id: 'ice',
  label: '얼음',
  description: '거친 셀 경계 사이에 광택 있는 빙판이 생깁니다.',
  sizeM: 0.095,
  depthM: 0.002,
  color: '#a6c9d6',
  roughness: 0.12,
  distribution: (p) => f.multiply(f.invert(p.fissure()), f.mix(0.74, 1, p.low)),
})
effect({
  category: '기후',
  id: 'frost',
  label: '서리',
  description: '각진 결정을 비스듬히 겹쳐 성에를 만듭니다.',
  sizeM: 0.012,
  depthM: 0.0008,
  color: '#d6e7ee',
  roughness: 0.66,
  distribution: (p) =>
    f.maximum(
      f.multiply(p.fissure(1), 0.81),
      f.multiply(p.fissure(0.4, 3, p.at), f.smooth(p.clouds(3), -0.25, 0.16)),
    ),
})
effect({
  category: '기후',
  id: 'sandDeposition',
  label: '모래 퇴적',
  description: '바람에 구부러진 물결과 홈을 따라 모래가 쌓입니다.',
  sizeM: 0.077,
  depthM: 0.005,
  color: '#c8a467',
  roughness: 0.92,
  distribution: (p) => f.mix(p.low, tone(p.lines(false, 1, f.multiply(0.35, p.clouds(2)))), 0.47),
})
effect({
  category: '암석',
  id: 'strata',
  label: '지층',
  description: '긴 수평 층을 구부려 층리를 만듭니다.',
  sizeM: 0.063,
  depthM: 0.0016,
  color: '#9d6748',
  roughness: 0.82,
  distribution: (p) => tone(p.lines(false, 1, f.multiply(0.7, p.clouds(6)))),
})
effect({
  category: '암석',
  id: 'sediment',
  label: '퇴적물',
  description: '층 사이를 작은 퇴적 알갱이로 채웁니다.',
  sizeM: 0.022,
  depthM: 0.001,
  color: '#b79a73',
  roughness: 0.89,
  distribution: (p) => f.maximum(f.multiply(p.low, p.drop(0.54)), f.smooth(p.streak(0.18), 0.05, 0.33)),
})
effect({
  category: '암석',
  id: 'erosion',
  label: '침식',
  description: '강한 물길이 바위의 돌출부에 골을 팝니다.',
  sizeM: 0.03,
  depthM: 0.004,
  color: '#7b7466',
  roughness: 0.91,
  profile: 'recess',
  distribution: (p) =>
    f.multiply(
      p.high,
      f.smooth(f.add(p.streak(0.14, true), f.multiply(p.clouds(3), 0.45)), -0.03, 0.29),
    ),
})
effect({
  category: '암석',
  id: 'mineralVein',
  label: '광맥',
  description: '굽은 등고선을 따라 다른 광물을 채웁니다.',
  sizeM: 0.19,
  widthM: 0.005,
  depthM: 0.0006,
  color: '#dfd8c0',
  roughness: 0.39,
  distribution: (p) => f.line(p.clouds(1, 0, p.warp(0.18)), p.width, p.width * 0.25),
})
effect({
  category: '목재',
  id: 'annualRing',
  label: '나이테',
  description: '중심에서 멀어질수록 반복되는 동심원 결을 휩니다.',
  sizeM: 0.012,
  depthM: 0.00016,
  color: '#884c29',
  roughness: 0.64,
  distribution: (p) =>
    tone(f.sine(f.add(f.multiply(p.radial(), 1 / p.size), f.multiply(p.clouds(7), 0.6)))),
})
effect({
  category: '목재',
  id: 'knot',
  label: '옹이',
  description: '셀 중심에 타원형 심재와 휘어진 결을 놓습니다.',
  sizeM: 0.18,
  depthM: 0.00042,
  color: '#51301e',
  roughness: 0.56,
  distribution: (p) => {
    const d = p.cells(1, 0, point.stretch(p.at, [0.52, 1, 1])).distance
    return f.multiply(f.smooth(d, 0.42, 0.15), f.mix(0.55, 1, tone(f.sine(f.multiply(d, 18)))))
  },
})
effect({
  category: '목재',
  id: 'woodFiber',
  label: '목섬유',
  description: '일정 방향으로 흐르는 목질부의 짙은 섬유를 드러냅니다.',
  sizeM: 0.003,
  depthM: 0.00017,
  color: '#7e4b2a',
  roughness: 0.71,
  distribution: (p) => f.maximum(p.fiber(), f.multiply(tone(p.streak(0.014)), 0.73)),
})
effect({
  category: '목재',
  id: 'bark',
  label: '나무껍질',
  description: '길게 늘어난 수피 조각 사이에 깊은 틈을 둡니다.',
  sizeM: 0.045,
  depthM: 0.009,
  color: '#72452a',
  roughness: 0.93,
  distribution: (p) =>
    f.smooth(p.cells(1, 0, point.stretch(p.warp(0.11), [1, 0.22, 1])).edge, 0.01, 0.11),
})
effect({
  category: '직물',
  id: 'thread',
  label: '실',
  description: '약하게 비틀린 섬유 다발을 나란히 놓습니다.',
  sizeM: 0.003,
  depthM: 0.0006,
  color: '#afa99b',
  roughness: 0.74,
  distribution: (p) => tone(p.lines(false, 1, f.multiply(0.08, p.lines(true, 2, p.clouds(4))))),
})
effect({
  category: '직물',
  id: 'fuzz',
  label: '보풀',
  description: '실 표면에서 짧은 섬유가 드문드문 솟습니다.',
  sizeM: 0.002,
  depthM: 0.00045,
  color: '#ded6c7',
  roughness: 0.98,
  distribution: (p) =>
    f.multiply(f.maximum(p.fiber(), f.smooth(p.streak(0.2, true), 0.15, 0.52)), p.drop(4)),
})
effect({
  category: '직물',
  id: 'stitch',
  label: '스티치',
  description: '일정한 간격의 바늘땀마다 실이 둥글게 올라옵니다.',
  sizeM: 0.012,
  depthM: 0.0013,
  color: '#dac8a5',
  roughness: 0.77,
  distribution: (p) =>
    f.multiply(
      f.smooth(p.lines(false, 3, f.multiply(p.clouds(2), 0.03)), 0.85, 1),
      f.smooth(p.lines(true), -0.72, -0.36),
    ),
})

/** Standalone substrates and coat materials can also be attached to any existing mask. */
function substrate(
  id: string,
  label: string,
  description: string,
  swatch: string,
  roughness: number,
  sizeM: number,
  depthM: number,
  relief: (p: Fields) => Field,
) {
  const defaults = { seed: 7, color: swatch, roughness, sizeM, depthM }
  add(
    id + '@1',
    entry(id === 'substrate' ? '기초 표면' : '건축', label, description, defaults, { at: location }),
    declare(
      z.strictObject({
        as: name,
        seed: seed.default(7),
        at: ref.optional(),
        color: hex.default(swatch),
        roughness: ratio.default(roughness),
        sizeM: size.default(sizeM),
        depthM: size.default(depthM),
      }),
      { value: matter },
      (o, read) => {
        const p = patterns(
          o.at ? read(o.at, 'point', 'm') : point.world(),
          o.sizeM,
          o.seed,
          surface.of({}),
          0.05 * o.sizeM,
        )
        const h = f.clamp(relief(p))
        return {
          value: surface.of({
            color: color.scale(color.hex(o.color), f.mix(0.61, 1, h)),
            roughness: o.roughness,
            relief: h,
            depth: o.depthM,
            occlusion: f.mix(0.68, 1, h),
          }),
        }
      },
    ),
  )
}
substrate('substrate', '바탕재', '덧칠할 거친 바탕을 만듭니다.', '#95917f', 0.86, 0.016, 0.001, (p) =>
  tone(p.clouds()),
)
substrate('mortar', '모르타르', '고운 모래 속에 기포를 넣습니다.', '#b4ab98', 0.91, 0.006, 0.0018, (p) =>
  f.subtract(tone(p.clouds()), f.multiply(0.54, p.drop())),
)
substrate('plaster', '회벽', '흙손 자국 위에 잔결을 얹습니다.', '#dbd4bf', 0.83, 0.063, 0.002, (p) =>
  f.mix(tone(p.streak(0.2)), tone(p.clouds(0.07, 5)), 0.25),
)
substrate(
  'tile',
  '도기 타일',
  '사각 타일의 유약과 줄눈을 만듭니다.',
  '#8ba09a',
  0.23,
  0.18,
  0.004,
  (p) => {
    const t = f.tiles({ size: [p.size, p.size], plane: 'xy', at: p.at, seed: p.seed })
    return f.multiply(f.smooth(t.edge, p.size * 0.006, p.size * 0.026), f.mix(0.73, 1, t.random()))
  },
)
