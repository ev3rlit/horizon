import { path, series, type Point } from '@everlight/compose'
export { distance, pointAt, type Point } from '@everlight/compose'

export type Lane = 'north' | 'south'
export const lanes: Lane[] = ['north', 'south']
export const waterway = { north: '북쪽 물길', south: '남쪽 물길' }
export const width = 1080,
  height = 600
export const beacon = { x: 962, y: 315 }
export const reefs: Point[] = [
  { x: 201, y: 119 },
  { x: 206, y: 493 },
  { x: 311, y: 301 },
  { x: 499, y: 207 },
  { x: 523, y: 402 },
  { x: 690, y: 302 },
  { x: 806, y: 127 },
  { x: 810, y: 480 },
]
export const channels = {
  north: path([
    [-22, 159],
    [108, 177],
    [220, 238],
    [326, 195],
    [423, 105],
    [557, 94],
    [660, 194],
    [769, 238],
    [861, 209],
    [925, 288],
  ]),
  south: path([
    [-22, 441],
    [85, 433],
    [225, 370],
    [336, 409],
    [459, 509],
    [586, 493],
    [651, 412],
    [748, 373],
    [860, 395],
    [925, 331],
  ]),
}

export const hulls = {
  skiff: { name: '붉은 돛', hp: 32, speed: 61, armor: 0, radius: 15, leak: 1, bounty: 3 },
  kite: { name: '갈치 날개', hp: 26, speed: 108, armor: 0, radius: 11, leak: 1, bounty: 3 },
  iron: { name: '철갑선', hp: 100, speed: 44, armor: 7, radius: 19, leak: 2, bounty: 6 },
  shoal: { name: '떼배', hp: 30, speed: 78, armor: 0, radius: 10, leak: 1, bounty: 2 },
  whale: {
    name: '왕관고래',
    hp: 1050,
    speed: 33,
    armor: 13,
    radius: 32,
    leak: 8,
    bounty: 50,
    stopOnReverse: true,
    onSpawn: 'alarm',
    onCast: { effect: 'Exposed', event: 'crown' },
  },
}
export type Hull = keyof typeof hulls
const group = (lane: Lane, unit: Hull, count: number, start: number, step: number) =>
  series(count, start, step, { lane, unit })
export const watches = [
  {
    name: '먼 바다의 불씨',
    tip: '붉은 돛이 먼저 옵니다. 두 물길이 가까워지는 암초를 살펴보세요.',
    entries: [
      ...group('north', 'skiff', 2, 0, 18),
      ...group('south', 'skiff', 3, 36, 55),
      ...group('north', 'skiff', 5, 53, 26),
    ],
  },
  {
    name: '비늘 바람',
    tip: '갈치 날개는 매우 빠릅니다. 등대를 코앞에 둔 무리를 종으로 되돌리세요.',
    entries: [
      ...group('south', 'kite', 6, 0, 17),
      ...group('north', 'iron', 2, 12, 100),
      ...group('south', 'skiff', 4, 110, 17),
      ...group('north', 'kite', 3, 159, 15),
    ],
  },
  {
    name: '무리 짓는 그림자',
    tip: '떼배가 한꺼번에 옵니다. 불항아리 하나로 여러 척에 불을 붙일 수 있습니다.',
    entries: [
      ...group('north', 'shoal', 12, 0, 7),
      ...group('south', 'shoal', 11, 35, 7),
      ...group('south', 'iron', 2, 90, 61),
      ...group('north', 'skiff', 6, 120, 14),
    ],
  },
  {
    name: '철갑의 행진',
    tip: '철갑은 작은 포탄을 튕겨냅니다. 작살로 갑주를 깎거나 렌즈의 힘을 모으세요.',
    entries: [
      ...group('north', 'iron', 6, 0, 43),
      ...group('south', 'iron', 4, 26, 52),
      ...group('south', 'kite', 8, 65, 15),
      ...group('north', 'kite', 6, 155, 13),
    ],
  },
  {
    name: '깊은 곳의 왕',
    tip: '왕관고래가 닿으면 등대가 꺼집니다. 종으로 고래를 멈추고 4초 동안 갑주를 벗기세요.',
    entries: [
      ...group('north', 'whale', 1, 0, 1),
      ...group('south', 'iron', 3, 6, 65),
      ...group('south', 'shoal', 12, 60, 9),
      ...group('north', 'skiff', 5, 142, 24),
      ...group('south', 'kite', 6, 281, 15),
      ...group('north', 'iron', 2, 225, 54),
    ],
  },
]
export const emplacements = {
  bolt: {
    name: '작살탑',
    text: '한 척의 갑주를 3초간 4 깎습니다.',
    cost: 42,
    upgrade: 46,
    range: [158, 178],
    power: [17, 29],
    delay: [0.7, 0.55],
    attack: 'Pierce',
  },
  fire: {
    name: '불항아리',
    text: '반경 70 안에 폭발하고 2초간 태웁니다.',
    cost: 54,
    upgrade: 50,
    range: [154, 168],
    power: [13, 19],
    delay: [1.35, 1.1],
    attack: 'Ignite',
    splash: 70,
  },
  lens: {
    name: '집광경',
    text: '주변 공격탑의 위력과 사거리를 늘립니다. 중첩됩니다.',
    cost: 34,
    upgrade: 42,
    range: [258, 302],
    power: [5, 9],
    delay: [0, 0],
    aura: { effect: 'Focus', range: [22, 36] },
  },
} satisfies Record<
  string,
  {
    name: string
    text: string
    cost: number
    upgrade: number
    range: [number, number]
    power: [number, number]
    delay: [number, number]
  } & ({ attack: string; splash?: number } | { aura: { effect: string; range: [number, number] } })
>
export type TowerKind = keyof typeof emplacements
export const buildings = Object.keys(emplacements) as TowerKind[]
export const lensRange = emplacements.lens.aura.range
export const bellPrice = 3
export const returnSeconds = 3
export const horizon = 20
export const stepSeconds = 1 / horizon
export const interval = Math.round(stepSeconds * 1e6)
