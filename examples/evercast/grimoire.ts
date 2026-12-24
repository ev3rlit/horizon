import { castIntervals, hz } from './gas'
import { nodeCount, type Spell } from './spell'

// Times in the catalogue are in seconds. Only the simulation handles ticks.
type Aim = 'self' | 'weak' | 'enemy' | 'cluster' | 'ally' | 'front' | 'caster'
function skill(
  title: string,
  detail: string,
  aim: Aim,
  wind: number,
  cost: number,
  rest: number,
  life = 0,
  radius = 0,
) {
  return { title, detail, aim, wind, cost, rest, life, radius }
}
// A shield branch is one permanent upgrade. Count the declaration, never
// repeated casts, equipment changes or the mage's innate basic form.
export const shieldRules = { base: 16, step: 6, levels: 3, wait: 4, recovery: 3, supportLimit: 90 }
export function wardRank(spell: Spell) {
  return spell.filter((g) => g.via && g.form === 'shield').length
}
export function wardCapacity(spell: Spell) {
  const { base, step, levels } = shieldRules
  return base + step * Math.min(levels, wardRank(spell))
}
export const skills = {
  meteor: skill(
    '낙성 의식',
    '영창을 마치면 운석이 떨어져 광역 피해와 밀쳐내기를 줍니다.',
    'cluster',
    8,
    24,
    12,
    0,
    166,
  ),
  aegis: skill(
    '수정 성벽',
    '전방에서 적 탄을 흡수합니다. 파괴되면 저장한 힘을 방출합니다.',
    'front',
    1,
    14,
    10,
    6,
    142,
  ),
  spring: skill(
    '생명의 성역',
    '다친 아군 주위에서 매초 회복하고 저주와 침묵을 정화합니다.',
    'weak',
    1,
    16,
    11,
    5,
    155,
  ),
  hasteAura: skill(
    '별의 박자',
    '주변 아군의 영창을 가속하고 적 탄을 느리게 합니다.',
    'self',
    0.7,
    12,
    10,
    6,
    196,
  ),
  curse: skill(
    '가시 저주',
    '시전할 때마다 피해를 받고 회복이 피해로 바뀝니다. 사망 시 전염됩니다.',
    'enemy',
    0.8,
    12,
    9,
    6,
  ),
  bless: skill('태양의 축복', '체력이 낮은 아군에게 방벽과 공격력 증가를 줍니다.', 'weak', 0.65, 10, 7, 5),
  golem: skill(
    '석상 파수꾼',
    '도발하고 탄을 막는 골렘을 세웁니다. 파괴되면 작은 골렘 둘로 분열합니다.',
    'front',
    1.5,
    16,
    12,
    9,
    42,
  ),
  bond: skill(
    '생명의 매듭',
    '아군과 피해를 나누고 마나를 전달합니다. 연결이 끊어지면 폭발합니다.',
    'ally',
    0.6,
    10,
    9,
    6,
  ),
  tether: skill(
    '파멸의 실',
    '적 둘을 묶어 피해를 공유시킵니다. 실이 끊어지면 폭발합니다.',
    'enemy',
    1,
    13,
    10,
    6,
  ),
  trap: skill('서리 덫', '적의 발밑에 덫을 놓아 폭발과 기절을 일으킵니다.', 'enemy', 0.8, 10, 9, 5, 95),
  weather: skill(
    '뇌우',
    '전장 전체에 1초마다 벼락이 내립니다. 감전된 적을 우선합니다.',
    'self',
    1.8,
    18,
    12,
    5,
  ),
  morph: skill('별짐승 변신', '몸집이 커지고 기본 위력과 저항이 증가합니다.', 'self', 0.7, 12, 10, 6),
  channel: skill(
    '마력의 샘',
    '정신 집중 중 매초 마나를 소비해 주변 아군에게 마나와 방벽을 줍니다.',
    'self',
    0.5,
    8,
    9,
    4,
    200,
  ),
  well: skill('중력 우물', '적과 적의 투사체를 중심으로 끌어당깁니다.', 'cluster', 1.2, 14, 10, 5, 180),
  portal: skill(
    '차원문',
    '통과한 아군의 탄을 적의 뒤로 보내 되돌아오게 합니다.',
    'front',
    0.8,
    12,
    10,
    6,
    170,
  ),
  mirror: skill('반사 거울', '적 투사체의 소유권과 방향을 뒤집습니다.', 'front', 1.2, 18, 11, 4, 140),
  hush: skill('침묵 지대', '영창 중인 적을 우선해 범위 안의 시전을 끊습니다.', 'caster', 0.45, 15, 12, 2, 98),
  storm: skill(
    '원소 폭풍',
    '지나가는 아군 탄을 전격으로 바꾸고 번개를 연쇄합니다.',
    'front',
    0.7,
    12,
    9,
    5,
    190,
  ),
  gate: skill('증폭 관문', '통과한 아군 탄의 위력을 70% 높입니다.', 'front', 0.6, 12, 9, 6, 185),
  fork: skill('분열 관문', '통과한 아군의 탄을 세 갈래로 나눕니다.', 'front', 0.7, 14, 10, 5, 170),
  reverse: skill('역류 지대', '적 탄의 진행 방향을 돌려보냅니다.', 'front', 0.8, 12, 10, 4, 150),
  pillar: skill('번개 기둥', '두 기둥을 잇는 전류로 적을 반복 타격합니다.', 'cluster', 1.1, 13, 9, 4, 118),
  mist: skill('달안개', '주변 아군을 감춰 자동 조준을 방해합니다.', 'self', 0.5, 12, 9, 4, 160),
  freeze: skill(
    '멈춘 시간',
    '근처 적 탄을 정지시키고 해제할 때 얼음 속성을 부여합니다.',
    'front',
    0.65,
    14,
    10,
    3,
    158,
  ),
  dome: skill(
    '천공 방패',
    '아군 실드 +15, 초과분은 방벽으로 전환합니다. 동료가 있으면 기본 공격도 보호로 전환합니다.',
    'self',
    1.2,
    17,
    12,
    0,
    210,
  ),
  purify: skill('새벽의 기도', '가장 다친 아군을 치유하고 저주와 침묵을 해제합니다.', 'weak', 0.7, 10, 7),
}
export type Skill = keyof typeof skills
function reaction(title: string, detail: string, rest: number) {
  return { title, detail, rest }
}
export const passives = {
  shatter: reaction('유리꽃', '자신의 실드가 깨지면 공격자에게 14 피해를 주고 마나 8을 회복합니다.', 6),
  recharge: reaction('예비 실드', '아군의 개인 실드가 깨지면 즉시 12만큼 다시 채웁니다.', 10),
  guardian: reaction('수호 서약', '아군이 긴 영창을 시작하면 방벽 24를 부여합니다.', 6),
  rewind: reaction('시간 회귀', '아군이 쓰러질 때 2초 전의 체력과 위치로 되돌립니다. 전투당 한 번.', 60),
  spite: reaction('가시 갑옷', '피격 시 공격자에게 피해를 돌려줍니다.', 3),
  mercy: reaction('온기', '아군의 실드나 방벽이 깨지면 주변 아군을 회복합니다.', 5),
  battery: reaction('마력 순환', '기본 주문을 쓰면 마나가 부족한 동료에게 마나 10을 줍니다.', 3),
  counter: reaction('영창 차단', '적이 긴 영창을 시작하면 0.5초 뒤 한 번 차단합니다.', 14),
  shelter: reaction('위기 감지', '피격으로 아군 체력이 절반 아래가 되면 방벽 18을 줍니다.', 6),
  theft: reaction('마력 탈취', '적의 축복이나 변신을 빼앗습니다.', 10),
  reflect: reaction('되비추기', '접근하는 적 탄 하나를 적에게 되쏩니다.', 7),
  bloom: reaction('마지막 꽃', '동료가 쓰러지면 남은 아군의 체력을 회복합니다.', 5),
  copy: reaction('마력 공명', '마나가 가득 찬 상태에서 아군의 기본 주문을 절반 위력으로 복제합니다.', 8),
  cleanse: reaction('청명', '저주받거나 침묵한 아군을 즉시 정화합니다.', 8),
}
export type Passive = keyof typeof passives
const pact = (
  title: string,
  detail: string,
  mods: Partial<
    Record<
      | 'power'
      | 'wind'
      | 'delay'
      | 'mana'
      | 'health'
      | 'rest'
      | 'shots'
      | 'speed'
      | 'size'
      | 'hp'
      | 'pool'
      | 'spread'
      | 'repeat',
      number
    >
  > = {},
) => ({ title, detail, mods })
export const contracts = {
  grand: pact('대마법', '위력 +150% · 영창 +2초', { power: 2.5, delay: 2 }),
  quick: pact('속성 주문', '영창 −70% · 위력 −40%', { wind: 0.3, power: 0.6 }),
  surge: pact('마력 과충전', '위력 2배 · 마나 비용 3배', { power: 2, mana: 3 }),
  double: pact('이중 영창', '두 번 발동 · 영창 +80%', { wind: 1.8, repeat: 0.35 }),
  stride: pact('이동 영창', '영창 중 정상 이동 · 위력 −25%', { power: 0.75 }),
  focusLock: pact('절대 집중', '위력 3배 · 기본 영창 중 이동 불가, 저항 −20', { power: 3 }),
  fuse: pact('지연 폭발', '폭발 반경 3배 · 적중 후 2초 뒤 폭발'),
  finale: pact('최후의 주문', '위력 5배 · 기본 주문 전투당 1회', { power: 5 }),
  blood: pact('혈마법', '마나 대신 최대 체력 8% 소비', { mana: 0, health: 0.08 }),
  glass: pact('유리 대포', '위력 +120% · 최대 체력 −50%', { power: 2.2, hp: 0.5 }),
  immortal: pact('불멸의 계약', '체력 40%로 한 번 부활 · 위력 −30%', { power: 0.7 }),
  armor: pact('마력 갑옷', '피해의 70%를 마나로 흡수 · 마나 회복 ⅓'),
  burn: pact('생명 연소', '잃은 체력 비율만큼 위력 증가 · 외부 회복 반감'),
  void: pact('공허의 계약', '최대 마나 3배 · 자연 회복 없음', { pool: 3 }),
  frenzy: pact('광전사의 맹세', '영창과 대기 절반 · 매초 최대 체력 2% 소모', { rest: 0.5, wind: 0.5 }),
  fractal: pact('무한 분열', '적중 시 둘로 분열 · 세대마다 위력 −60%, 최대 4세대'),
  giant: pact('거대한 별', '탄 크기 5배 · 비행 속도 −70%', { size: 5, speed: 0.3 }),
  scatter: pact('산탄', '12발을 부채꼴로 발사 · 개별 위력 −85%', { shots: 12, spread: 0.088, power: 0.15 }),
  pure: pact('순수한 마법', '기본 위력 3배 · 하위 주문 봉인', { power: 3 }),
  chaos: pact('불안정한 마력', '하위 주문 2회 · 기본 주문 실패 확률 20%'),
  compress: pact('압축', '하위 노드당 기본 위력 +45% · 분기 비활성'),
  resonance: pact('마법의 메아리', '3초 뒤 주문 반복 · 대기 시간 2배', { repeat: 3, rest: 2 }),
  mono: pact('원소 독점', '단일 원소 위력 3배 · 다른 원소 사용 및 융합 봉인', { power: 3 }),
}
export type Pact = keyof typeof contracts
export type Loadout = { skill: Skill; passive: Passive; pact?: Pact }
export const slotLabel = { skill: '스킬', passive: '패시브', pact: '계약' } as const
export const library = { skill: skills, passive: passives, pact: contracts }
export function casting(m: Loadout & { spell: Spell; stats: { haste: number } }) {
  const complexity = Math.min(12, nodeCount(m.pact === 'pure' ? [m.spell[0]] : m.spell) - 1)
  const mod = m.pact ? contracts[m.pact].mods : {}
  const [wind, mana] = {
    projectile: [0.66, 8],
    orb: [0.95, 10],
    field: [0.86, 10],
    shield: [0.76, 9],
    beam: [0.87, 9],
  }[m.spell[0].form]
  return {
    wind: Math.round(hz * ((wind + 0.055 * complexity) * (mod.wind ?? 1) + (mod.delay ?? 0))),
    mana: Math.ceil((mana + complexity * 0.5) * (mod.mana ?? 1)),
    rest: Math.round(castIntervals[m.stats.haste] * (mod.rest ?? 1)),
    power: (mod.power ?? 1) * (m.pact === 'compress' ? 1 + (m.spell.length - 1) * 0.45 : 1),
    mod,
  }
}
