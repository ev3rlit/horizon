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
// repeated casts, equipment changes or the animal's innate basic form.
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
    '운석 낙하',
    '충전을 마치면 하늘에서 운석이 떨어져 광역 피해와 밀쳐내기를 줍니다.',
    'cluster',
    8,
    24,
    12,
    0,
    166,
  ),
  aegis: skill(
    '굴절 장벽',
    '전방에서 적 탄을 흡수합니다. 깨지면 저장한 에너지를 방출합니다.',
    'front',
    1,
    14,
    10,
    6,
    142,
  ),
  spring: skill(
    '맑은 샘',
    '다친 아군 주위에 샘이 솟아 매초 회복하고 회복 역전과 침묵을 씻어 냅니다.',
    'weak',
    1,
    16,
    11,
    5,
    155,
  ),
  hasteAura: skill(
    '가속장',
    '주변 아군의 충전을 가속하고 적 탄을 느리게 합니다.',
    'self',
    0.7,
    12,
    10,
    6,
    196,
  ),
  curse: skill(
    '회복 역전',
    '시전할 때마다 피해를 받고 회복이 피해로 바뀝니다. 쓰러지면 옆으로 옮습니다.',
    'enemy',
    0.8,
    12,
    9,
    6,
  ),
  bless: skill('햇볕 충전', '체력이 낮은 아군에게 방벽과 공격력 증가를 줍니다.', 'weak', 0.65, 10, 7, 5),
  golem: skill(
    '돌탑 쌓기',
    '적의 시선을 끌고 탄을 막는 돌탑을 세웁니다. 무너지면 작은 돌탑 둘로 나뉩니다.',
    'front',
    1.5,
    16,
    12,
    9,
    42,
  ),
  bond: skill(
    '공명 연결',
    '아군과 피해를 나누고 에너지를 전달합니다. 연결이 끊어지면 폭발합니다.',
    'ally',
    0.6,
    10,
    9,
    6,
  ),
  tether: skill(
    '공유 회로',
    '적 둘을 전류로 묶어 피해를 공유시킵니다. 회로가 끊어지면 폭발합니다.',
    'enemy',
    1,
    13,
    10,
    6,
  ),
  trap: skill('살얼음판', '적의 발밑을 얼려 폭발과 기절을 일으킵니다.', 'enemy', 0.8, 10, 9, 5, 95),
  weather: skill(
    '뇌우',
    '전장 전체에 1초마다 벼락이 내립니다. 감전된 적을 우선합니다.',
    'self',
    1.8,
    18,
    12,
    5,
  ),
  morph: skill('털 부풀리기', '몸집이 커지고 기본 위력과 저항이 증가합니다.', 'self', 0.7, 12, 10, 6),
  channel: skill(
    '되새김질',
    '가만히 서서 매초 에너지를 소비해 주변 아군에게 에너지와 방벽을 줍니다.',
    'self',
    0.5,
    8,
    9,
    4,
    200,
  ),
  well: skill('중력 우물', '적과 적의 탄을 중심으로 끌어당깁니다.', 'cluster', 1.2, 14, 10, 5, 180),
  portal: skill(
    '공간 굴절면',
    '통과한 아군의 탄을 적의 뒤로 보내 되돌아오게 합니다.',
    'front',
    0.8,
    12,
    10,
    6,
    170,
  ),
  mirror: skill('반사면', '적 탄의 소유권과 방향을 뒤집습니다.', 'front', 1.2, 18, 11, 4, 140),
  hush: skill('진공 구역', '충전 중인 적을 우선해 범위 안의 시전을 끊습니다.', 'caster', 0.45, 15, 12, 2, 98),
  storm: skill(
    '정전기 폭풍',
    '지나가는 아군 탄을 전격으로 바꾸고 번개를 연쇄합니다.',
    'front',
    0.7,
    12,
    9,
    5,
    190,
  ),
  gate: skill('증폭 렌즈', '통과한 아군 탄의 위력을 70% 높입니다.', 'front', 0.6, 12, 9, 6, 185),
  fork: skill('분광면', '통과한 아군의 탄을 세 갈래로 나눕니다.', 'front', 0.7, 14, 10, 5, 170),
  reverse: skill('맞바람', '적 탄의 진행 방향을 돌려보냅니다.', 'front', 0.8, 12, 10, 4, 150),
  pillar: skill('방전 기둥', '두 지점을 잇는 전류로 적을 반복 타격합니다.', 'cluster', 1.1, 13, 9, 4, 118),
  mist: skill('아침 안개', '주변 아군을 감춰 자동 조준을 방해합니다.', 'self', 0.5, 12, 9, 4, 160),
  freeze: skill(
    '급속 냉각',
    '근처 적 탄을 정지시키고 해제할 때 얼음 속성을 부여합니다.',
    'front',
    0.65,
    14,
    10,
    3,
    158,
  ),
  dome: skill(
    '돔 보호막',
    '아군 보호막 +15, 초과분은 방벽으로 전환합니다. 동료가 있으면 기본 공격도 보호로 전환합니다.',
    'self',
    1.2,
    17,
    12,
    0,
    210,
  ),
  purify: skill('털 고르기', '가장 다친 아군을 치유하고 회복 역전과 침묵을 해제합니다.', 'weak', 0.7, 10, 7),
}
export type Skill = keyof typeof skills
function reaction(title: string, detail: string, rest: number) {
  return { title, detail, rest }
}
export const passives = {
  shatter: reaction('파열 반동', '자신의 보호막이 깨지면 공격자에게 14 피해를 주고 에너지 8을 회복합니다.', 6),
  recharge: reaction('예비 보호막', '아군의 개인 보호막이 깨지면 즉시 12만큼 다시 채웁니다.', 10),
  guardian: reaction('무리 본능', '아군이 긴 충전을 시작하면 방벽 24를 부여합니다.', 6),
  rewind: reaction('되감기', '아군이 쓰러질 때 2초 전의 체력과 위치로 되돌립니다. 전투당 한 번.', 60),
  spite: reaction('정전기 털', '피격 시 공격자에게 피해를 돌려줍니다.', 3),
  mercy: reaction('온기', '아군의 보호막이나 방벽이 깨지면 주변 아군을 회복합니다.', 5),
  battery: reaction('에너지 나눔', '기본 마법을 쓰면 에너지가 부족한 동료에게 에너지 10을 줍니다.', 3),
  counter: reaction('방해 전파', '적이 긴 충전을 시작하면 0.5초 뒤 한 번 차단합니다.', 14),
  shelter: reaction('위기 감지', '피격으로 아군 체력이 절반 아래가 되면 방벽 18을 줍니다.', 6),
  theft: reaction('에너지 가로채기', '적의 햇볕 충전이나 털 부풀리기를 빼앗습니다.', 10),
  reflect: reaction('되받아치기', '접근하는 적 탄 하나를 적에게 되쏩니다.', 7),
  bloom: reaction('무리의 위로', '동료가 쓰러지면 남은 아군의 체력을 회복합니다.', 5),
  copy: reaction('따라 하기', '에너지가 가득 찬 상태에서 아군의 기본 마법을 절반 위력으로 복제합니다.', 8),
  cleanse: reaction('털 털기', '회복 역전이나 침묵에 걸린 아군을 즉시 정화합니다.', 8),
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
  grand: pact('대출력', '위력 +150% · 충전 +2초', { power: 2.5, delay: 2 }),
  quick: pact('성급함', '충전 −70% · 위력 −40%', { wind: 0.3, power: 0.6 }),
  surge: pact('과충전', '위력 2배 · 에너지 비용 3배', { power: 2, mana: 3 }),
  double: pact('이중 충전', '두 번 발동 · 충전 +80%', { wind: 1.8, repeat: 0.35 }),
  stride: pact('산책 시전', '충전 중 정상 이동 · 위력 −25%', { power: 0.75 }),
  focusLock: pact('꼼짝 않기', '위력 3배 · 기본 충전 중 이동 불가, 저항 −20', { power: 3 }),
  fuse: pact('지연 폭발', '폭발 반경 3배 · 적중 후 2초 뒤 폭발'),
  finale: pact('단 한 방', '위력 5배 · 기본 마법 전투당 1회', { power: 5 }),
  blood: pact('제 살 깎기', '에너지 대신 최대 체력 8% 소비', { mana: 0, health: 0.08 }),
  glass: pact('여린 속살', '위력 +120% · 최대 체력 −50%', { power: 2.2, hp: 0.5 }),
  immortal: pact('끈질긴 생명력', '체력 40%로 한 번 부활 · 위력 −30%', { power: 0.7 }),
  armor: pact('에너지 완충', '피해의 70%를 에너지로 흡수 · 에너지 회복 ⅓'),
  burn: pact('궁지에 몰림', '잃은 체력 비율만큼 위력 증가 · 외부 회복 반감'),
  void: pact('비축 본능', '최대 에너지 3배 · 자연 회복 없음', { pool: 3 }),
  frenzy: pact('흥분 상태', '충전과 대기 절반 · 매초 최대 체력 2% 소모', { rest: 0.5, wind: 0.5 }),
  fractal: pact('연쇄 분열', '적중 시 둘로 분열 · 세대마다 위력 −60%, 최대 4세대'),
  giant: pact('거대 탄체', '탄 크기 5배 · 비행 속도 −70%', { size: 5, speed: 0.3 }),
  scatter: pact('산탄', '12발을 부채꼴로 발사 · 개별 위력 −85%', { shots: 12, spread: 0.088, power: 0.15 }),
  pure: pact('단순함', '기본 위력 3배 · 하위 마법 봉인', { power: 3 }),
  chaos: pact('변덕', '하위 마법 2회 · 기본 마법 실패 확률 20%'),
  compress: pact('압축', '하위 노드당 기본 위력 +45% · 분기 비활성'),
  resonance: pact('늦은 메아리', '3초 뒤 마법 반복 · 대기 시간 2배', { repeat: 3, rest: 2 }),
  mono: pact('외골수', '단일 원소 위력 3배 · 다른 원소 사용 및 융합 봉인', { power: 3 }),
}
export type Pact = keyof typeof contracts
export type Loadout = { skill: Skill; passive: Passive; pact?: Pact }
export const slotLabel = { skill: '스킬', passive: '패시브', pact: '습성' } as const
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
