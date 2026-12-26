import type { Encounter, MemberId, QuestId, Travel } from '../campaign/types'
import type { HabitatId } from '../habitats'

export type Quest = {
  id: QuestId
  name: string
  region: HabitatId
  clues: string[]
  encounter: Encounter | null
  after: string | null
  tech: string | null
  join: MemberId | null
  silver: number
  hint: string
}

const quest = (
  id: QuestId,
  name: string,
  region: HabitatId,
  silver: number,
  tech: string | null,
  hint: string,
  encounter: Encounter | null = null,
  after: string | null = null,
  join: MemberId | null = null,
  clues: string[] = [],
): Quest => ({ id, name, region, silver, tech, hint, encounter, after, join, clues })

export const quests: Record<QuestId, Quest> = {
  Q01: quest('Q01', '빈 우리', 'farm', 20, 'counter', '진흙 발자국 또는 수레', 'mill', 'wheel', null, [
    'mud',
    'driver',
  ]),
  Q02: quest(
    'Q02',
    '길을 막는 라마',
    'grassland',
    30,
    'split',
    '초원 · 탄 울타리와 발자국',
    'R1',
    'chime',
    3,
    ['fence', 'tracks'],
  ),
  Q03: quest('Q03', '강을 거스르는 배', 'riverside', 20, 'pierce', '나루 · 바깥 매듭'),
  Q04: quest('Q04', '갈대섬의 파수꾼', 'riverside', 30, 'recharge', '강변 · 갈대섬', 'R2', 'rack', 5),
  Q05: quest('Q05', '두 번 온 편지', 'woodland', 20, 'cleanse', '우체국 · 두 소인'),
  Q06: quest('Q06', '속 빈 나무', 'woodland', 30, 'echo', '숲 · 나무 속 메아리', 'R3', 'tree', 4),
  Q07: quest('Q07', '그늘의 길이', 'desert', 20, 'stride', '그늘 우물 · 해시계'),
  Q08: quest('Q08', '모래에 묻힌 경보', 'desert', 30, 'nova', '사막 · 신호탑', 'R4', 'mirror', 6),
  Q09: quest('Q09', '마지막 발자국', 'snowfield', 20, 'guardian', '대피소 · 귀가 명부'),
  Q10: quest(
    'Q10',
    '큰 종을 지키는 무리',
    'snowfield',
    30,
    'rewind',
    '설원 정상 · 수호자',
    'R5',
    'rescue',
  ),
  Q11: quest('Q11', '저녁 여섯 시', 'snowfield', 0, null, '정상의 큰 종 · 신호 분리'),
}
export const chapterOrder = Object.values(quests)
// All groups must be satisfied, with one reported route per group.
const requirements: Record<QuestId, QuestId[][]> = {
  Q01: [],
  Q02: [],
  Q03: [],
  Q04: [['Q03']],
  Q05: [['Q02', 'Q04']],
  Q06: [['Q05']],
  Q07: [['Q04', 'Q06']],
  Q08: [['Q07']],
  Q09: [['Q06'], ['Q08']],
  Q10: [['Q09']],
  Q11: chapterOrder.filter((q) => q.id !== 'Q11').map((q) => [q.id]),
}
export const questStarts: Record<QuestId, string[]> = {
  Q01: ['mud', 'driver', 'pen', 'mill'],
  Q02: ['fence', 'tracks', 'R1'],
  Q03: ['knots'],
  Q04: ['R2'],
  Q05: ['post'],
  Q06: ['R3'],
  Q07: ['well'],
  Q08: ['R4'],
  Q09: ['shelter'],
  Q10: ['R5'],
  Q11: ['summit'],
}
const gates: Record<HabitatId, QuestId | null> = {
  farm: null,
  grassland: null,
  riverside: null,
  woodland: 'Q05',
  desert: 'Q07',
  snowfield: 'Q09',
}
export const signals = {
  Q02: 'home',
  Q04: 'home',
  Q10: 'home',
  Q06: 'danger',
  Q08: 'danger',
  Q09: 'danger',
}
export const crossing = ['outer', 'inner', 'left', 'right', 'left']
export const escort = ['rescue', 'wind', 'marker', 'shelter']
export const tracks = ['rabbit', 'rabbit', 'sheep']
export const angles = ['1', '2', '3']
export const radios: QuestId[] = ['Q03', 'Q05', 'Q07', 'Q09']

export const reported = (t: Travel, id: QuestId) =>
  t.receipts.some((r) => r.key === t.trip + '/report/' + id)
export function canStart(id: QuestId, completed: ReadonlySet<QuestId>) {
  return !completed.has(id) && requirements[id].every((group) => group.some((q) => completed.has(q)))
}
function reports(t: Travel) {
  return new Set(chapterOrder.filter((q) => reported(t, q.id)).map((q) => q.id))
}
export function availableQuests(t: Travel): Quest[] {
  const done = reports(t)
  return chapterOrder.filter((q) => canStart(q.id, done))
}
export function questProgress(t: Travel, id: QuestId) {
  const { quest, step, clues, puzzle } = t
  if (quest === id && step !== 'idle') return { quest, step, clues, puzzle }
  return t.paused?.find((q) => q.quest === id)
}
export const nextQuest = (t: Travel) => t.quest ?? availableQuests(t)[0]?.id ?? null
export function unlocked(t: Travel, region: HabitatId) {
  if (!Object.hasOwn(gates, region)) return false
  const gate = gates[region]
  return gate === null || t.signs.includes(region) || reported(t, gate) || canStart(gate, reports(t))
}
export const level = (t: Pick<Travel, 'xp'>) => Math.min(12, 1 + Math.floor(t.xp / 100))

const entrances: Record<string, string> = {
  mill: '방앗간',
  R1: '낮은 종탑',
  R2: '갈대섬',
  R3: '속 빈 나무',
  R4: '신호탑',
  R5: '설원 정상',
}
const aftermath: Record<string, string> = {
  wheel: '물레 옆 종줄',
  chime: '찐빵의 방울',
  rack: '건조대 · 젖은 악보',
  tree: '나무 속 경보 문양',
  mirror: '북쪽 관측대 · 빛의 방향',
}
/** Reconstruct the next instruction from committed milestones, including a suspended puzzle. */
export function objective(t: Travel): string {
  if (!t.quest) {
    if (t.ending === 'parade') return '귀가 행렬'
    if (t.ending === 'home') return '동료 이야기'
    return '자유 탐험'
  }
  const q = quests[t.quest]
  if (t.step === 'report') return radios.includes(q.id) ? '이정표 또는 목장 종에 보고' : '목장 종에 보고'
  if (t.step === 'ready' && q.encounter) return entrances[q.encounter] + ' · 출전'
  const v = t.puzzle?.values ?? []
  if (t.step === 'after') {
    if (q.id === 'Q10')
      return ['정상 · 세 마리 구조', '바람막이까지 호위', '표지목까지 호위', '대피소까지 호위'][v.length]
    return aftermath[q.after!]
  }
  if (q.id === 'Q02' && t.clues.length)
    return t.clues.includes('fence') ? '새끼 발자국' : '그을린 울타리'
  if (q.id === 'Q03' && v.length)
    return v.length === 1 ? '안쪽 매듭' : '종 · 왼쪽 → 오른쪽 → 왼쪽 (' + (v.length - 2) + '/3)'
  if (q.id === 'Q05' && v.length) return '붉은 흙 우편함'
  if (q.id === 'Q07' && v.length) return '반사판 · 동 → 남 → 서'
  if (q.id === 'Q09' && v.length) return '토끼 둘 · 양 하나 (' + v.filter(Boolean).length + '/3)'
  return q.hint
}
