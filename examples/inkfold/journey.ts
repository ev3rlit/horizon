import { column, row, side, square, turnOver } from './grid'

export const masks = {
  crow: { name: '먹까마귀', short: '까마귀', hp: 3, power: 2, pattern: '학이 있는 한 칸을 쏩니다.' },
  fox: {
    name: '여우탈',
    short: '여우',
    hp: 5,
    power: 2,
    pattern: '학을 가로지르는 줄을 번갈아 긋습니다.',
  },
  carapace: {
    name: '등불거북',
    short: '거북',
    hp: 6,
    power: 2,
    pattern: '학과 상하좌우 네 칸을 누릅니다.',
  },
  hart: {
    name: '달을 삼킨 사슴',
    short: '사슴',
    hp: 13,
    power: 3,
    pattern: '학과 접힌 반대편까지 뿔을 뻗습니다.',
  },
}
export type Mask = keyof typeof masks
export const kinds = Object.keys(masks) as Mask[]
export const chapters = ['그믐 나루', '솔바람 숲', '벼루 골짜기', '가면의 뜰', '검은 달의 산']
export const paths = {
  brook: { name: '여울길', text: '숨 +2', hp: 2, ink: 0 },
  pass: { name: '능선길', text: '먹 +2', hp: 0, ink: 2 },
}
export type Path = keyof typeof paths
export const talismans = {
  brush: { name: '긴 갈대붓', text: '붓끝이 한 칸 더 닿습니다.', attribute: 'Reach', strength: 1 },
  cut: { name: '금빛 칼깃', text: '붓끝의 첫 피해가 1 늘어납니다.', attribute: 'Edge', strength: 1 },
  echo: {
    name: '산울림',
    text: '그림자가 죽으면 두 칸 안의 다른 적에게 피해 2. 연쇄됩니다.',
    attribute: 'Burst',
    strength: 2,
  },
  silk: {
    name: '비단 소매',
    text: '접는 동안 받는 타격을 각각 1씩 줄입니다.',
    attribute: 'Silk',
    strength: 1,
  },
  cinnabar: {
    name: '붉은 인주',
    text: '접은 자리에 맞은 적의 피해가 2 더 늘어납니다.',
    attribute: 'Seal',
    strength: 2,
  },
  dew: {
    name: '이슬 매듭',
    text: '샘에서 숨을 2 더 얻고, 새 전투마다 먹을 하나 얻습니다.',
    attribute: 'Dew',
    strength: 1,
  },
  step: {
    name: '바람신',
    text: '모서리를 딛고 대각선으로 한 칸 걸을 수 있습니다.',
    attribute: 'Diagonal',
    strength: 1,
  },
  thorn: {
    name: '잔먹 가시',
    text: '붓끝에 맞은 적은 이번 수와 다음 수가 끝날 때 피해를 1씩 더 받습니다.',
    attribute: 'Bleed',
    strength: 1,
  },
}
export type Charm = keyof typeof talismans
export const charms = Object.keys(talismans) as Charm[]
export type PathChoice = { path: Path; charm: Charm; rotation: number; reverse: boolean }
type Cast = [kind: Mask, at: number][]
type Stage = { bird: number; foes: Cast; wells: number[] }
const prologue: Stage = { bird: 16, foes: [['crow', 18]], wells: [] }
const rooms: Record<Path, Stage[]> = {
  brook: [
    {
      bird: 17,
      foes: [
        ['crow', 7],
        ['fox', 11],
      ],
      wells: [18],
    },
    {
      bird: 16,
      foes: [
        ['fox', 8],
        ['carapace', 6],
      ],
      wells: [13],
    },
    {
      bird: 11,
      foes: [
        ['crow', 13],
        ['carapace', 7],
        ['fox', 18],
      ],
      wells: [22],
    },
    {
      bird: 16,
      foes: [
        ['hart', 7],
        ['crow', 18],
        ['fox', 6],
      ],
      wells: [13],
    },
  ],
  pass: [
    {
      bird: 11,
      foes: [
        ['carapace', 13],
        ['crow', 6],
      ],
      wells: [17],
    },
    {
      bird: 8,
      foes: [
        ['fox', 16],
        ['crow', 18],
        ['crow', 6],
      ],
      wells: [11],
    },
    {
      bird: 21,
      foes: [
        ['carapace', 3],
        ['fox', 1],
        ['carapace', 18],
      ],
      wells: [13],
    },
    {
      bird: 18,
      foes: [
        ['hart', 6],
        ['carapace', 16],
        ['crow', 11],
      ],
      wells: [7],
    },
  ],
}
export function stage(route: PathChoice[]) {
  const last = route.at(-1)
  if (!last) return prologue
  const entry = rooms[last.path][route.length - 1]
  const move = (at: number) => {
    let q = last.reverse ? turnOver(at, 'across') : at
    for (let i = 0; i < last.rotation; i++) q = square(side - 1 - row(q), column(q))
    return q
  }
  return {
    bird: move(entry.bird),
    foes: entry.foes.map(([kind, at]) => [kind, move(at)] as [Mask, number]),
    wells: entry.wells.map(move),
  }
}
export function threats(kind: Mask, at: number, turn: number, orientation: number) {
  const vertical = (turn + orientation) % 2 === 0
  if (kind === 'fox')
    return Array.from({ length: side }, (_, k) =>
      vertical ? square(column(at), k) : square(k, row(at)),
    )
  if (kind === 'carapace')
    return Array.from({ length: side * side }, (_, i) => i).filter(
      (i) => Math.abs(row(at) - row(i)) + Math.abs(column(at) - column(i)) <= 1,
    )
  if (kind === 'hart') {
    const reflected = turnOver(at, vertical ? 'down' : 'across')
    return [
      ...new Set([
        at,
        reflected,
        ...(turn % 3 === 0 ? [turnOver(at, vertical ? 'across' : 'down')] : []),
      ]),
    ]
  }
  return [at]
}
