import {
  compileMaterialCoats,
  scatterMaterialStrokes,
  type MaterialCoat,
  type MaterialStroke,
} from '@everlight/rendering/material'
import { coatIds, type CoatId, type SurfaceId } from './surfaces'

type UV = readonly [number, number]
type Mask = readonly MaterialStroke[]
type Chart = 'xy' | 'xz' | 'zy' | 'uv' | 'round' | 'disk'
type Layer = MaterialCoat<CoatId>

// The local chart always runs bottom to top. It is not the tiled material UV.
// Lines, rings and spatters combine by maximum coverage so joints stay soft.
const line = (radius: number, ...points: UV[]): MaterialStroke => ({
  points,
  radius,
  value: 1,
  hardness: 0.12,
  mode: 'max',
})
const spot = (x: number, y: number, radius: number) => line(radius, [x, y])
const band = (y: number, r: number) => line(r, [0, y], [1, y])
const border = (r: number) => line(r, [0, 0], [1, 0], [1, 1], [0, 1], [0, 0])
function circle(radius: number, width: number, x = 0.5, y = 0.5) {
  return line(
    width,
    ...Array.from({ length: 41 }, (_, i): UV => {
      const angle = (i / 20) * Math.PI
      return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius]
    }),
  )
}
const specks = (seed: number, count: number, radius: number) =>
  scatterMaterialStrokes({
    seed,
    count,
    repeat: false,
    radius: [radius * 0.17, radius],
    value: [0.18, 0.68],
    hardness: 0.19,
    mode: 'max',
  })
const ends = (r: number): Mask => [band(0, r), band(1, r)]
const strip = (r: number): Mask => [line(r, [0, 0], [0, 1]), line(r, [1, 0], [1, 1])]
const drips: Mask = [
  line(0.039, [0.13, 1], [0.13, 0.57]),
  line(0.019, [0.15, 1], [0.15, 0.29]),
  line(0.048, [0.68, 1], [0.68, 0.8]),
  line(0.025, [0.84, 1], [0.84, 0.51]),
]
const layer = (top: CoatId, amount: number, strokes: Mask, follow = 0.8): Layer => ({
  top,
  amount,
  strokes,
  follow,
})
function part(title: string, base: SurfaceId | 'floor', chart: Chart, first: Layer, ...rest: Layer[]) {
  return { title, base, chart, layers: [first, ...rest] }
}
const tide = layer('silt', 0.42, [band(0, 0.39), ...specks(42, 17, 0.062)])
const runoff = layer('haze', 0.23, drips)
const verdigris = layer('patina', 0.51, [band(0, 0.31), ...specks(6, 15, 0.15)])
const joint = layer('oxide', 0.64, [...ends(0.17), ...specks(9, 13, 0.093)], 0.56)
const ironEdge = layer('rub', 0.32, [border(0.13)], 0.33)
const nick = layer('fiber', 0.46, [border(0.074), ...specks(17, 12, 0.071)])
const nail = layer('oxide', 0.62, [circle(0.42, 0.16), ...specks(2, 12, 0.14)])
const wiping = layer('oil', 0.51, [line(0.32, [0.25, 0.53], [0.75, 0.47])], 0.22)
const salts = layer('chalk', 0.38, [band(0.05, 0.09), ...drips])
const foliage = layer('tip', 0.41, [spot(0.5, 1, 0.26), ...strip(0.1), ...specks(15, 9, 0.095)])
const root = layer('moss', 0.5, [band(0, 0.31), ...specks(19, 13, 0.08)])
const grit = layer('silt', 0.34, [border(0.09), ...specks(77, 13, 0.08)])
const seat = layer('scuff', 0.56, [line(0.31, [0.38, 0.48], [0.62, 0.48])], 0.29)
const bezel = layer('patina', 0.72, [circle(0.458, 0.077), ...specks(37, 16, 0.071)])
const glow = layer('soot', 0.49, [band(1, 0.33), ...drips])
const glass = layer('haze', 0.29, [band(0, 0.14), ...drips, ...specks(38, 12, 0.045)])
const sideGrain = layer('silt', 0.38, [...strip(0.13), band(0, 0.1)])
const chalkEdge = layer('chalk', 0.26, [border(0.12)])
const seam = layer('oxide', 0.63, [border(0.1), ...specks(21, 8, 0.091)])

// Order is bottom to top. Reusing a recipe shares the mask, never the amount
// of an individual application. Each stamp is required to bind a named part.
export const parts = {
  handle: part(
    '문고리',
    'brass',
    'xy',
    layer('patina', 0.68, [spot(0.5, 0.95, 0.25), ...specks(20, 13, 0.065)]),
    layer(
      'burnish',
      0.98,
      [line(0.29, [0.08, 0.4], [0.2, 0.16], [0.47, 0.06], [0.75, 0.16], [0.92, 0.36])],
      0.08,
    ),
  ),
  backplate: part(
    '문고리 받침',
    'brass',
    'disk',
    bezel,
    layer('burnish', 0.82, [line(0.17, [0.4, 0.49], [0.53, 0.55], [0.65, 0.49])], 0.16),
  ),
  gatePanel: part(
    '철문 문짝',
    'steel',
    'xy',
    layer('oxide', 0.46, [band(0.05, 0.13), ...drips]),
    layer('rub', 0.42, [spot(0.16, 0.49, 0.072)], 0.28),
  ),
  gateBacking: part('문 안쪽 철판', 'iron', 'xy', tide, seam),
  gatePost: part('문 세로대', 'steel', 'xy', joint, ironEdge),
  gateRail: part('문 가로대', 'steel', 'xy', layer('oxide', 0.61, [...strip(0.12), band(0, 0.12)])),
  inlay: part(
    '황동 장식선',
    'brass',
    'xy',
    layer('patina', 0.48, [border(0.16), ...specks(63, 12, 0.12)]),
  ),
  rivet: part('문 리벳', 'brass', 'disk', bezel, layer('burnish', 0.63, [spot(0.5, 0.55, 0.35)], 0.12)),
  kickplate: part(
    '문 하단 보호판',
    'brass',
    'xy',
    verdigris,
    layer(
      'burnish',
      0.67,
      [line(0.12, [0.15, 0.31], [0.67, 0.43]), line(0.078, [0.42, 0.61], [0.81, 0.64])],
      0.23,
    ),
  ),
  lintel: part('문 인방', 'steel', 'xy', seam, runoff),
  threshold: part('문턱', 'marble', 'xz', grit, seat),

  lampBase: part(
    '랜턴 벽판',
    'iron',
    'xy',
    seam,
    layer('oxide', 0.71, [spot(0.5, 0.78, 0.29), spot(0.5, 0.31, 0.27)]),
  ),
  lampArm: part('랜턴 지지봉', 'iron', 'uv', joint),
  lampBrace: part('랜턴 버팀쇠', 'brass', 'uv', layer('patina', 0.71, ends(0.31))),
  lampHook: part('랜턴 연결봉', 'iron', 'uv', joint),
  lampRoof: part(
    '랜턴 지붕',
    'iron',
    'round',
    layer('oxide', 0.73, [band(0, 0.19), band(0.93, 0.21), ...specks(17, 27, 0.09)], 0.47),
    runoff,
  ),
  lampShade: part('랜턴 등갓', 'light', 'round', glow, layer('haze', 0.26, [band(0, 0.25)])),
  lampFoot: part(
    '랜턴 받침',
    'iron',
    'round',
    layer('soot', 0.43, [band(0, 0.65)]),
    layer('oxide', 0.86, [band(1, 0.32), ...specks(16, 27, 0.17)], 0.51),
  ),
  lampGuard: part(
    '랜턴 보호 살대',
    'iron',
    'uv',
    layer('oxide', 0.88, [band(0, 0.24), band(1, 0.19), ...specks(14, 13, 0.083)], 0.43),
  ),
  cable: part('전등 줄', 'iron', 'uv', layer('oxide', 0.35, ends(0.16))),
  socket: part('전구 소켓', 'iron', 'uv', joint),
  bulb: part('전구', 'light', 'uv', layer('soot', 0.47, [band(1, 0.41)])),

  brickwork: part('적벽돌 외벽', 'brick', 'xy', layer('silt', 0.38, [band(0.07, 0.085)]), runoff),
  plaster: part('회반죽 외벽', 'stucco', 'xy', layer('silt', 0.39, [band(0.08, 0.1)]), runoff),
  plinth: part('기단', 'stone', 'xy', root, tide),
  cornice: part('몰딩', 'marble', 'xy', layer('silt', 0.28, [band(0, 0.29), ...drips])),
  brickBand: part(
    '장식 벽돌',
    'brick',
    'xy',
    layer('moss', 0.36, [band(1, 0.21), ...specks(27, 17, 0.07)]),
  ),
  coping: part('지붕 덮개', 'clay', 'xy', salts),
  chimney: part('굴뚝', 'stucco', 'xy', layer('soot', 0.57, [band(1, 0.32), ...drips])),
  chimneyCap: part('굴뚝 덮개', 'clay', 'xz', layer('soot', 0.54, [spot(0.5, 0.5, 0.45), border(0.12)])),
  pipe: part('배수관', 'brass', 'uv', verdigris, layer('patina', 0.48, [band(1, 0.1), ...drips])),
  collar: part('배수관 이음쇠', 'brass', 'uv', layer('patina', 0.8, ends(0.32))),
  pipeAnchor: part('배수관 고정대', 'iron', 'xy', seam),
  arch: part('아치 쐐기돌', 'marble', 'xy', grit, runoff),
  keystone: part('아치 종석', 'marble', 'xy', chalkEdge, runoff),
  pillar: part('아치 기둥', 'marble', 'xy', layer('silt', 0.25, [...ends(0.12), ...drips])),
  capital: part('기둥 머리', 'marble', 'xy', grit),
  footing: part('기둥 받침', 'marble', 'xy', tide, root),
  fanPane: part('부채꼴 유리', 'glass', 'disk', layer('haze', 0.36, [circle(0.46, 0.12), ...drips])),
  spoke: part('방사형 창살', 'iron', 'uv', joint),
  fanRing: part('부채창 장식 고리', 'brass', 'xy', verdigris),
  boss: part('부채창 중앙 장식', 'brass', 'disk', bezel),
  pane: part('창유리', 'glass', 'xy', glass),
  mullion: part('세로 창살', 'iron', 'xy', joint),
  transom: part('가로 창살', 'iron', 'xy', layer('oxide', 0.55, [...strip(0.14), band(1, 0.13)])),
  sill: part('창턱', 'marble', 'xy', grit, runoff),
  head: part('창 인방', 'marble', 'xy', chalkEdge, runoff),
  shutter: part('덧문', 'steel', 'xy', seam, runoff),
  louver: part('덧문 살', 'steel', 'xy', layer('oxide', 0.48, [...strip(0.12), band(0, 0.19)])),
  canopy: part('차양 원단', 'fabric', 'xz', layer('sun', 0.3, [band(0.71, 0.47), ...strip(0.08)])),
  valance: part('차양 앞단', 'fabric', 'xy', layer('haze', 0.36, [band(0, 0.29), ...drips])),
  scallop: part('차양 물결 장식', 'fabric', 'disk', layer('sun', 0.43, [circle(0.46, 0.13)])),
  awningBrace: part('차양 지지대', 'iron', 'uv', joint),

  crateCore: part('상자 속판', 'wood', 'xy', sideGrain),
  board: part('상자 앞뒤 판재', 'wood', 'xy', sideGrain, nick),
  side: part('상자 옆판', 'wood', 'zy', sideGrain, nick),
  brace: part('상자 대각선 보강목', 'wood', 'xy', nick, layer('oil', 0.34, strip(0.2))),
  post: part(
    '상자 세로 기둥',
    'wood',
    'xy',
    nick,
    layer(
      'oxide',
      0.32,
      [0.07, 0.5, 0.93].map((y) => spot(0.5, y, 0.1)),
    ),
  ),
  rail: part('상자 가로 보강목', 'wood', 'xy', nick),
  corner: part('상자 모서리', 'wood', 'zy', tide, nick),
  lid: part('상자 뚜껑', 'wood', 'xz', nick, layer('oil', 0.31, ends(0.26))),
  nail: part('상자 못', 'iron', 'disk', nail, layer('rub', 0.56, [spot(0.5, 0.5, 0.38)], 0.3)),
  braceNail: part('보강목 못', 'iron', 'disk', nail),
  benchSlat: part('벤치 좌판', 'wood', 'xz', nick, wiping),
  leg: part('벤치 다리', 'iron', 'zy', tide, joint),
  strap: part('벤치 연결 금구', 'brass', 'zy', verdigris, layer('burnish', 0.5, strip(0.19), 0.24)),

  pot: part(
    '토분',
    'clay',
    'round',
    tide,
    layer('chalk', 0.34, [band(0.818, 0.032), band(0.975, 0.017), ...drips]),
  ),
  potSoil: part(
    '화분 흙',
    'soil',
    'xz',
    layer('loam', 0.72, [circle(0.46, 0.11), spot(0.5, 0.5, 0.25)]),
  ),
  curb: part('화단 경계석', 'stone', 'xz', grit, layer('moss', 0.44, [border(0.11)])),
  bed: part('화단 흙', 'soil', 'xz', layer('loam', 0.66, [border(0.1), ...specks(11, 21, 0.14)])),
  trunk: part('귤나무 줄기', 'bark', 'xy', root, layer('fiber', 0.21, [...specks(88, 15, 0.079)])),
  citrusLeaf: part('귤나무 잎', 'leaf', 'uv', foliage),
  orange: part(
    '귤 열매',
    'fruit',
    'uv',
    layer('blush', 0.47, [band(0.68, 0.24)]),
    layer('moss', 0.46, [band(1, 0.16)]),
  ),
  vine: part('담쟁이 줄기', 'bark', 'xy', layer('moss', 0.5, [band(1, 0.32), ...specks(16, 33, 0.095)])),
  ivyLeaf: part('담쟁이 잎', 'leaf', 'uv', layer('tip', 0.36, [...strip(0.18), spot(0.5, 1, 0.18)])),
  stem: part('풀 줄기', 'bark', 'xy', layer('loam', 0.44, [band(0, 0.42)])),
  rosette: part('화초 잎', 'leaf', 'uv', layer('tip', 0.51, [spot(0.5, 1, 0.2)])),
  underlay: part('판석 틈', 'floor', 'xz', layer('loam', 0.59, [border(0.27), ...specks(44, 39, 0.12)])),
  paving: part('바닥 판석', 'floor', 'xz', layer('moss', 0.29, [border(0.091)]), seat),
}
export type PartId = keyof typeof parts
const placement: Record<string, Mask> = {
  전체: [spot(0.5, 0.5, 1.2)].map((mark) => ({ ...mark, hardness: 1 })),
  가장자리: [border(0.16)],
  위쪽: [band(1, 0.29)],
  아래쪽: [band(0, 0.31)],
  가운데: [spot(0.5, 0.5, 0.42)],
  물줄기: drips,
  반점: specks(82, 32, 0.12),
}
export const wear = compileMaterialCoats(
  {
    ...Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, value.layers])),
    ...Object.fromEntries(
      Object.entries(placement).map(([key, mask]) => [key, [layer('silt', 0.4, mask)]]),
    ),
  },
  coatIds,
  96,
)
export const placements = Object.keys(placement).map((name) => ({
  name,
  mask: wear.stacks[name][0].mask,
}))
