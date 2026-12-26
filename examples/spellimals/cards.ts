import {
  shieldRules,
  wardRank,
  skills,
  passives,
  contracts,
  slotLabel,
  type Loadout,
  type Skill,
  type Passive,
} from './grimoire'
import type { SpeciesId } from './species'
import { flying } from './spell'
import { z } from 'zod'
import { castIntervals, grow, progression, type Attributes, type Rule, type Rules } from './gas'
import {
  compatible,
  compose,
  define,
  elements,
  elementName,
  forms,
  formName,
  motions,
  motionName,
  stream,
  type Edit,
  type Element,
  type Form,
  type Spell,
} from './spell'

export const sides = ['dawn', 'dusk'] as const
export type Side = (typeof sides)[number]
export type Animal = Loadout & {
  id: number
  name: string
  stats: Attributes
  spell: Spell
  appearance?: { species: SpeciesId; coat: number }
}
export type Team = { units: Animal[]; rules: Rules }
export type Party = Record<Side, Team>
export const seedType = z.uint32()
// Fifty names, in a fixed order: seeds shuffle positions, not spellings.
const names =
  '보리 두부 콩이 감자 호두 모찌 밤톨 구름 초코 라떼 만두 찐빵 순무 땅콩 도토리 설기 누룽지 고구마 솜이 참깨 우유 버터 단추 조약돌 쑥떡 ' +
  '인절미 식빵 수수 귀리 메밀 율무 팥이 완두 옥수수 당근 오이 가지 피망 양파 토란 연근 우엉 곶감 살구 자두 앵두 매실 유자 탱자 모과'

export function recruit(seed: number, side: Side, id: number, round: number): Animal {
  const dice = stream(seed, side, 'mage', id, round)
  const element = stream(seed, side, 'elements', Math.floor(id / elements.length)).shuffle(elements)[
    id % elements.length
  ]
  const form = stream(seed, side, 'forms', Math.floor(id / forms.length)).shuffle(forms)[
    id % forms.length
  ]
  const choose = <T extends string>(list: T[], channel: string) =>
    stream(seed, side, channel, Math.floor(id / list.length)).shuffle(list)[id % list.length]
  const skill = choose(
    (Object.keys(skills) as Skill[]).filter((k) => id >= 3 || k !== 'dome'),
    'schools',
  )
  const passive = choose(
    (Object.keys(passives) as Passive[]).filter((k) => id >= 3 || !['shatter', 'recharge'].includes(k)),
    'passives',
  )
  return {
    id,
    skill,
    passive,
    name: stream(seed, side, 'names').shuffle(names.split(' '))[id],
    stats: {
      health: 112 + dice.integer(30),
      mana: 36 + dice.integer(25),
      power: 11 + dice.integer(4),
      pace: 35 + dice.integer(19),
      resist: 3 + dice.integer(10),
      haste: 1 + dice.integer(4),
    },
    spell: define(form, element),
  }
}
export function company(seed: number, side: Side): Team {
  return { units: Array.from({ length: 3 }, (_, id) => recruit(seed, side, id, 0)), rules: grow() }
}

type Stat = keyof Attributes
type Action =
  | { kind: 'recruit' }
  | { kind: 'equip'; slot: 'skill' | 'passive' | 'pact'; key: string }
  | { kind: 'edit'; change: Edit }
  | { kind: 'stat'; stat: Stat; amount: number }
  | { kind: 'rule'; key: Rule; amount: number }
export type Card = {
  id: string
  title: string
  detail: string
  family:
    | '합류'
    | '형태'
    | '원소'
    | '궤적'
    | '발동'
    | '시전'
    | '효과'
    | '능력'
    | '규칙'
    | '스킬'
    | '습성'
    | '패시브'
  action: Action
}
type Family = Card['family']
function card(id: string, family: Family, title: string, detail: string, action: Action): Card {
  return { id, family, title, detail, action }
}
const mutation = (id: string, family: Family, title: string, detail: string, change: Edit) =>
  card(id, family, title, detail, { kind: 'edit', change })
const enhancement = (id: string, title: string, detail: string, stat: Stat, amount: number) =>
  card(id, '능력', title, detail, { kind: 'stat', stat, amount })
const expand = (id: string, title: string, detail: string, key: Rule) =>
  card(id, '규칙', title, detail, { kind: 'rule', key, amount: 1 })
export const trait: Record<Element, string> = {
  fire: '피해 +25% · 감전된 적에게 추가 피해',
  ice: '1.6초간 둔화 · 전격 연쇄 피해 증폭',
  bolt: '다른 적에게 번개가 튀고 감전을 남김',
  venom: '2.4초간 적의 저항 18 감소',
  gravity: '적을 끌어당기고 주위에 피해',
  light: '체력 비율이 가장 낮은 아군 회복',
  wind: '적을 밀어내고 탄속과 피해 증가',
}
const paths: Record<(typeof motions)[number], string> = {
  line: '대상을 향해 똑바로 비행',
  curve: '큰 호를 그리며 날아가고 피해 +30%',
  seek: '가까운 적을 추적하고 피해 +20%',
  bounce: '벽에서 두 번 반사하고 적을 한 번 관통',
  spiral: '나선으로 회전하며 판정 범위와 위력 증가',
  wave: '좌우로 흔들리며 두 번 관통',
  rush: '비행 중 가속하고 피해 +45%',
  return: '시전자에게 돌아오며 다시 타격',
}
export const formTrait: Record<Form, string> = {
  projectile: '빠른 에너지 탄으로 한 마리를 타격',
  beam: '일직선상의 적을 꿰뚫는 고출력 레이저',
  orb: '천천히 추적하다가 폭발하는 구체',
  field: '적의 발밑에서 세 번 맥동하는 에너지장',
  shield: '보호막을 두르고 반격탄 발사',
}
const summon = card(
  'recruit',
  '합류',
  '새 친구',
  '고유한 마법을 가진 동물 한 마리가 무리에 합류합니다.',
  {
    kind: 'recruit',
  },
)
const pool: Card[] = [
  summon,
  mutation('split', '발동', '삼중 분열', '적중 지점에서 새 원소의 탄 세 발이 갈라집니다.', {
    op: 'branch',
    when: 'hit',
    form: 'projectile',
    count: 3,
    ratio: 0.37,
  }),
  mutation(
    'nova',
    '발동',
    '잔류 에너지',
    '마법이 끝날 때 가까운 적의 발밑에 다른 원소의 에너지장을 남깁니다.',
    {
      op: 'branch',
      when: 'expire',
      form: 'field',
      count: 1,
      ratio: 0.68,
    },
  ),
  mutation('recast', '발동', '연쇄 조준', '처치 시 새로운 적에게 레이저 세 줄기를 쏩니다.', {
    op: 'branch',
    when: 'kill',
    form: 'beam',
    count: 3,
    ratio: 0.75,
  }),
  mutation('echo', '시전', '메아리', '같은 마법과 하위 효과를 0.3초 뒤에 65% 위력으로 반복합니다.', {
    op: 'wrap',
    delay: 18,
    spread: 0,
    ratio: 0.65,
  }),
  mutation('twin', '시전', '한 쌍', '75% 위력의 마법을 살짝 다른 방향으로 동시에 시전합니다.', {
    op: 'wrap',
    delay: 0,
    spread: 0.07,
    ratio: 0.75,
  }),
  mutation('drain', '효과', '에너지 흡수', '직접 준 피해의 45%만큼 자신의 체력을 회복합니다.', {
    op: 'append',
    part: { kind: 'drain', value: 0.45 },
  }),
  mutation('pierce', '효과', '관통', '세 마리를 더 꿰뚫고 탄속이 빨라집니다.', {
    op: 'append',
    part: { kind: 'pierce', value: 3 },
  }),
  mutation('blast', '효과', '충격파', '적중 지점 주변에 위력의 60%만큼 폭발 피해를 줍니다.', {
    op: 'append',
    part: { kind: 'blast', value: 0.6 },
  }),
  mutation('chain', '효과', '연쇄 방전', '마법이 근처 다른 적 두 마리에게 뛰어오릅니다.', {
    op: 'append',
    part: { kind: 'chain', value: 2 },
  }),
  mutation('power', '효과', '출력 보강', '마법의 위력 계산 중 임의의 위치에 8을 더합니다.', {
    op: 'insert',
    part: { kind: 'add', value: 8 },
  }),
  mutation('amplify', '효과', '증폭', '앞서 합성한 위력을 포함해 1.6배로 증폭합니다.', {
    op: 'append',
    part: { kind: 'scale', value: 1.6 },
  }),
  ...elements.map((element) =>
    mutation(element, '원소', elementName[element] + ' 융합', trait[element], {
      op: 'insert',
      part: { kind: 'element', element },
    }),
  ),
  ...motions.slice(1).map((motion) =>
    mutation(motion, '궤적', motionName[motion] + ' 궤도', paths[motion], {
      op: 'insert',
      part: { kind: 'motion', motion },
    }),
  ),
  ...forms.map((form) =>
    mutation(
      form,
      '형태',
      form === 'shield' ? '보호막 강화' : formName[form] + ' 추가',
      form === 'shield'
        ? '최대 보호막 +' +
            shieldRules.step +
            ' · 보호막 마법 합성 · 한 마리당 최대 ' +
            shieldRules.levels +
            '회'
        : '시전 시 무작위 원소의 ' + formName[form] + ' 마법을 55% 위력으로 추가합니다.',
      { op: 'branch', when: 'cast', form, count: 1, ratio: 0.55 },
    ),
  ),
  enhancement('heart', '든든한 아침', '최대 체력이 85 늘어납니다.', 'health', 85),
  enhancement('haste', '빠른 되새김', '시전 간격이 최대 0.3초 짧아집니다.', 'haste', 3),
  enhancement('iron', '두꺼운 겨울털', '모든 원소에 대한 저항이 최대 24 늘어납니다.', 'resist', 24),
  enhancement('focus', '무표정한 집중', '모든 마법 노드의 기본 위력이 5 높아집니다.', 'power', 5),
  expand('offer', '넓은 들판', '다음 보상부터 제시되는 카드가 1장 늘어납니다.', 'cardOfferCount'),
  expand('pick', '왕성한 식욕', '다음 보상부터 매번 1장을 더 선택합니다.', 'cardPickCount'),
  expand('reroll', '다시 둘러보기', '다음 보상부터 매번 1회 더 새로 뽑습니다.', 'cardRerollCount'),
]
const equipment = (['skill', 'passive', 'pact'] as const).flatMap((slot) =>
  Object.entries({ skill: skills, passive: passives, pact: contracts }[slot]).map(([key, value]) =>
    card(slot + '-' + key, slotLabel[slot], value.title, value.detail, { kind: 'equip', slot, key }),
  ),
)
export const cards = new Map([...pool, ...equipment].map((c) => [c.id, c]))
export const requiresTarget = (c: Card) =>
  c.action.kind === 'edit' || c.action.kind === 'stat' || c.action.kind === 'equip'
const maxStat: Partial<Attributes> = { resist: 60, haste: castIntervals.length - 1 }
// Preview and validate against the same eligible locations. This never
// draws from a composition stream or gives the player a choice of node.
export function preview(animal: Animal, c: Card) {
  const a = c.action
  if (a.kind === 'equip') {
    if (animal[a.slot] === a.key) return
    if (
      a.slot === 'pact' &&
      ['giant', 'scatter', 'fractal'].includes(a.key) &&
      !flying(animal.spell[0].form)
    )
      return
    return { kind: a.kind, slot: a.slot, before: animal[a.slot], after: a.key }
  }
  if (a.kind === 'stat') {
    const before = animal.stats[a.stat],
      after = Math.min(maxStat[a.stat] ?? Infinity, before + a.amount)
    if (after > before) return { kind: a.kind, stat: a.stat, before, after }
  } else if (a.kind === 'edit') {
    if (
      animal.pact === 'mono' &&
      (a.change.op === 'insert' || a.change.op === 'append') &&
      a.change.part.kind === 'element'
    )
      return
    if (
      a.change.op === 'branch' &&
      a.change.form === 'shield' &&
      wardRank(animal.spell) >= shieldRules.levels
    )
      return
    const nodes = compatible(animal.spell, a.change)
    if (nodes.length) return { kind: a.kind, nodes }
  }
}
export const accepts = (animal: Animal, c: Card) => !!preview(animal, c)
export function available(team: Team, c: Card) {
  const a = c.action
  if (a.kind === 'recruit') return team.units.length < team.rules.unitCapacity
  if (a.kind === 'rule')
    return (
      team.rules[a.key] < progression[a.key].max &&
      (a.key !== 'cardPickCount' || team.rules.cardPickCount + 1 < team.rules.cardOfferCount)
    )
  return team.units.some((m) => accepts(m, c))
}
export function offer(seed: number, round: number, side: Side, team: Team, rerolls = 0) {
  if (!Number.isInteger(rerolls) || rerolls < 0 || rerolls > team.rules.cardRerollCount)
    throw Error('Invalid reroll')
  const dice = stream(seed, round, side, 'offer', rerolls)
  const eligible = dice.shuffle(pool.filter((c) => available(team, c)))
  const picks: Card[] = []
  function include(f: (c: Card) => boolean) {
    const index = eligible.findIndex(f)
    if (index !== -1) picks.push(...eligible.splice(index, 1))
  }
  if (round === 1 || dice.integer(4) === 0) include((c) => c === summon)
  // Both captains get regular opportunities to expand. Missing the first
  // +1 pick by chance otherwise compounds into dozens of extra enemy cards.
  if (round % 3 === 0) {
    include((c) => c.id === 'pick')
    if (!picks.some((c) => c.id === 'pick')) include((c) => c.id === 'offer')
    if (!picks.some((c) => c.family === '규칙')) include((c) => c.family === '규칙')
  }
  include((c) => (round === 1 ? ['split', 'twin', 'echo'].includes(c.id) : c.action.kind === 'edit'))
  const hand = dice.shuffle([...picks, ...eligible].slice(0, team.rules.cardOfferCount))
  // Preserve recruitment and the first signature fork. Give one rotating slot
  // priority over ordinary edits; a wide hand can contain all three slots.
  const slots = ['pact', 'skill', 'passive'] as const
  const bonus = stream(seed, round, side, 'library', rerolls)
  const options = equipment.filter((c) => available(team, c))
  const replaceable = hand
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !picks.includes(c) && c.id !== 'recruit' && c.id !== 'pick')
  for (let j = 0; j < Math.min(3, Math.ceil(hand.length / 4)); j++) {
    const slot = slots[(round - 1 + j) % 3]
    const candidates = options.filter((c) => c.action.kind === 'equip' && c.action.slot === slot)
    const index = replaceable.pop()?.i
    if (index !== undefined && candidates.length) {
      const intro =
        rerolls === 0
          ? round === 2
            ? 'skill-dome'
            : round === 3
              ? 'passive-recharge'
              : undefined
          : undefined
      hand[index] = candidates.find((c) => c.id === intro) ?? bonus.pick(candidates)
    }
  }
  return hand
}

export const selection = z.strictObject({
  card: z.string().max(32),
  target: z.int().nonnegative().optional(),
})
export const decision = z.strictObject({
  rerolls: z.int().min(0).max(3),
  picks: z.array(selection).min(1).max(4),
})
export type PickCard = z.infer<typeof selection>
export type Decision = z.infer<typeof decision>

// A draft is one atomic edit. Bounds, card ownership and destinations are
// checked against the current offer, then against earlier choices in order.
export function applyDraft(seed: number, round: number, side: Side, team: Team, raw: Decision): Team {
  const { picks, rerolls } = decision.parse(raw)
  const offered = offer(seed, round, side, team, rerolls)
  if (
    picks.length !== team.rules.cardPickCount ||
    new Set(picks.map((p) => p.card)).size !== picks.length
  )
    throw Error('Wrong pick count')
  const next = { units: team.units.slice(), rules: team.rules }
  const rules: { key: Rule; amount: number }[] = []
  for (const pick of picks) {
    const c = offered.find((x) => x.id === pick.card)
    if (!c || !available(team, c) || requiresTarget(c) !== (pick.target !== undefined))
      throw Error('Invalid card')
    const a = c.action
    if (a.kind === 'recruit') next.units.push(recruit(seed, side, next.units.length, round))
    else if (a.kind === 'rule') rules.push(a)
    else {
      const animal = next.units[pick.target!]
      if (!animal || animal.id >= team.units.length) throw Error('Invalid target')
      const target = preview(team.units[animal.id], c)
      if (!target) throw Error('Invalid target')
      if (a.kind === 'edit')
        next.units[animal.id] = {
          ...animal,
          spell: compose(
            animal.spell,
            a.change,
            { card: c.id, round },
            stream(seed, round, side, animal.id, c.id),
          ),
        }
      else if (a.kind === 'equip') next.units[animal.id] = { ...animal, [a.slot]: a.key }
      else if (target.kind === 'stat')
        next.units[animal.id] = { ...animal, stats: { ...animal.stats, [a.stat]: target.after } }
    }
  }
  if (rules.length) next.rules = grow(team.rules, rules)
  return next
}

export function autoDraft(seed: number, round: number, side: Side, team: Team): Decision {
  const dice = stream(seed, round, side, 'pilot')
  // The optional spectator pilot alternates recruitment and specialisation.
  // It sees exactly the same hand and eligible targets as a human player.
  const wanted = 3 + Math.floor(round / 6)
  function priority(c: Card) {
    if (c.id === 'pick') return 3
    if (c.id === 'offer' && team.rules.cardOfferCount <= team.rules.cardPickCount + 1) return 2
    if (c.id === 'recruit') return team.units.length < wanted ? 1 : -1
    return 0
  }
  const hand = dice.shuffle(offer(seed, round, side, team)).sort((a, b) => priority(b) - priority(a))
  const picks: PickCard[] = []
  for (const c of hand) {
    const pick: PickCard = { card: c.id }
    if (requiresTarget(c)) {
      const valid = team.units.filter((m) => accepts(m, c))
      if (!valid.length) continue
      pick.target = dice.pick(valid).id
    }
    picks.push(pick)
    if (picks.length === team.rules.cardPickCount) break
  }
  return { picks, rerolls: 0 }
}
