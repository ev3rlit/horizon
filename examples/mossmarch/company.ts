import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import { AbilityRuntime, attributeSet, gameplay } from 'everlight-engine/gameplay'
import * as s from 'everlight-engine/gameplay/spells'

export const sides = ['blue', 'red'] as const
export const lanes = ['left', 'right'] as const
export const roles = ['guard', 'archer', 'mage', 'bear'] as const
export type Side = (typeof sides)[number]
export type Lane = (typeof lanes)[number]
export type Role = (typeof roles)[number]
export const opponent = (side: Side) => (side === 'blue' ? 'red' : 'blue')
export const across = (lane: Lane) => (lane === 'left' ? 'right' : 'left')

export const hz = 20,
  stepTicks = 1_000_000 / hz
export const seconds = 120,
  road = 1000,
  capacity = 12
export const gateHealth = 270,
  reserve = 12,
  initial = 7
export const rallyPrice = 1,
  recovery = 18,
  income = 1.6,
  harvest = 8
export const patrol = 16,
  levy = 0.4
export const tower = { reach: 235, power: 13, rest: 1.25 } as const
export const ranks = {
  guard: {
    name: '방패병',
    foe: '버섯병',
    price: 2,
    hp: 68,
    armor: 2,
    power: 9,
    reach: 65,
    pace: 76,
    windup: 5,
    rest: 0.85,
    size: 1,
    detail: '방패로 피해를 2씩 막아 뒤따르는 동료를 지켜요.',
  },
  archer: {
    name: '궁수',
    foe: '쇠뇌박쥐',
    price: 3,
    hp: 30,
    armor: 0,
    power: 12,
    reach: 218,
    pace: 70,
    windup: 8,
    rest: 1,
    size: 0.98,
    detail: '멀리서 적을 쏘고 별 표식을 남겨요. 마법사와 짝을 지으세요.',
  },
  mage: {
    name: '마법사',
    foe: '독버섯술사',
    price: 4,
    hp: 34,
    armor: 0,
    power: 14,
    reach: 176,
    pace: 66,
    windup: 7,
    rest: 1.25,
    size: 1.04,
    detail: '번개가 세 적을 잇고 별 표식이 있는 적에게 1.5배 피해를 줘요.',
  },
  bear: {
    name: '공성병',
    foe: '멧돼지 대장',
    price: 5,
    hp: 114,
    armor: 1,
    power: 16,
    reach: 72,
    pace: 54,
    windup: 10,
    rest: 1.35,
    size: 1.22,
    detail: '육중한 망치로 적 성문에 3배 피해를 줘요. 궁수로 호위하세요.',
  },
} as const
export const chapters = [
  {
    name: '이끼 여울',
    rank: '정찰',
    first: 5,
    pace: 6.7,
    order: ['guard', 'archer', 'guard', 'mage', 'bear', 'archer', 'guard', 'bear'],
  },
  {
    name: '버섯 협곡',
    rank: '습격',
    first: 3.5,
    pace: 5.4,
    order: ['archer', 'guard', 'bear', 'archer', 'mage', 'guard', 'archer', 'mage'],
  },
  {
    name: '가시 왕관',
    rank: '결전',
    first: 2,
    pace: 4.4,
    order: ['bear', 'archer', 'guard', 'mage', 'guard', 'bear', 'archer', 'guard', 'mage'],
  },
] as const
export const seedType = z.int().min(1).max(999999)
export const chapterType = z
  .int()
  .min(0)
  .max(chapters.length - 1)
const id = z.int().positive()
const counter = z.int().nonnegative()
const lane = z.enum(lanes)
const side = z.enum(sides)
const role = z.enum(roles)
const unit = z.strictObject({
  id,
  side,
  lane,
  role,
  distance: z.number().min(0).max(road),
  windup: z.strictObject({ target: id, release: counter }).nullable(),
})
export type Unit = z.infer<typeof unit>
export const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('send'), lane, role, revision: counter }),
  z.strictObject({ op: z.literal('rally'), lane, revision: counter }),
  z.strictObject({ op: z.literal('flag'), lane, revision: counter }),
])
export type Command = z.infer<typeof command>
export const field = records(
  'Mossmarch',
  1,
  z
    .strictObject({
      seed: seedType,
      chapter: chapterType,
      phase: z.enum(['ready', 'battle', 'paused', 'won', 'lost', 'draw']),
      revision: counter,
      flag: lane,
      raiders: counter,
      rallies: counter,
      spent: counter,
      defeated: counter,
      fallen: counter,
      bridges: z.strictObject({ left: side.nullable(), right: side.nullable() }),
      units: z.array(unit).max(capacity * 2),
    })
    .refine((data) => new Set(data.units.map((u) => u.id)).size === data.units.length),
)

const mark = s.effect(
  'Starlight',
  s.duration(s.seconds(3)),
  s.grantTag('Marked.Star'),
  s.stack({ by: 'target', maximum: 1, overflow: 'Refresh' }),
  s.cue('Star.Glint'),
)
export const Arrow = s.compose(s.impact, 'Arrow', s.append(s.apply(s.target(), mark)))
export const Lightning = s.chain(s.impact, {
  reach: 0,
  jump: 148,
  hitsByLevel: [3],
  alive: 'Health',
  amplify: { tag: 'Marked.Star', multiplier: 1.5 },
})
export const Salvo = s.compose(
  s.impact,
  'Watchtower',
  s.append(s.cooldown(s.seconds(tower.rest), 'Cooldown.Tower')),
)
export const Shot = { guard: s.impact, archer: Arrow, mage: Lightning.hit, bear: s.impact }
const wait = s.effect('Signal.Rest', s.duration(s.seconds(recovery)), s.grantTag('Cooldown.Rally'))
export const Rally = s.ability(
  'Rally',
  s.commit('Signal', s.pay(s.cost('Acorn', rallyPrice)), { cooldown: wait }),
  s.cue('Horn.Rally'),
)
export const Wind = s.effect(
  'Tailwind',
  s.duration(s.seconds(3)),
  s.change('Pace', 42),
  s.change('Power', 4),
  s.grantTag('March.Wind'),
  s.cue('Leaves.Rise'),
)
export const Orchard = s.effect(
  'Orchard',
  s.permanent(),
  s.every(s.seconds(income), s.change('Acorn', 1)),
)
const toll = (lane: Lane) =>
  s.effect(
    'Harvest.' + lane,
    s.permanent(),
    s.grantTag('Bridge.' + lane),
    s.every(s.seconds(harvest), s.change('Acorn', 1)),
  )
export const Harvest = { left: toll('left'), right: toll('right') }
const assemble = s.effect('Muster.Rest', s.duration(s.seconds(levy)), s.grantTag('Cooldown.Muster'))
const recruit = (kind: Role) =>
  s.ability(
    'Send.' + kind,
    s.commit('Recruit', s.pay(s.cost('Acorn', ranks[kind].price)), { cooldown: assemble }),
    s.cue('Gate.Open'),
  )
export const Muster = {
  guard: recruit('guard'),
  archer: recruit('archer'),
  mage: recruit('mage'),
  bear: recruit('bear'),
}
export const rest = (kind: Role) => 'Recover.' + kind
const classes = roles.flatMap((kind) => {
  const rank = ranks[kind]
  return [
    attributeSet(
      'Company.' + kind,
      { id: 'Health', base: rank.hp, min: 0, max: rank.hp },
      { id: 'Power', base: rank.power, min: 0 },
      { id: 'Pace', base: rank.pace, min: 0 },
    ),
    s.effect(rest(kind), s.duration(s.seconds(rank.rest)), s.grantTag('March.Rest')),
    Muster[kind],
  ]
})
const garrison = attributeSet(
  'Keep',
  { id: 'Health', base: gateHealth, min: 0, max: gateHealth },
  { id: 'Acorn', base: initial, min: 0, max: reserve },
)
export const combat = AbilityRuntime.processor()
export const plan = compileGame(
  game(
    gameplay({
      ...s.catalog(
        garrison,
        ...classes,
        s.impact,
        Arrow,
        Salvo,
        Orchard,
        Harvest.left,
        Harvest.right,
        Rally,
        Wind,
      ),
      scheduling: 'deadlines',
      actors: sides.map((id) => ({
        id,
        attributes: ['Keep'],
        grants: [Salvo.id, Rally.id, ...roles.map((k) => Muster[k].id)],
      })),
    }),
    field.declare({
      seed: 41,
      chapter: 0,
      phase: 'ready',
      revision: 0,
      flag: 'left',
      raiders: 0,
      rallies: 0,
      spent: 0,
      defeated: 0,
      fallen: 0,
      bridges: { left: null, right: null },
      units: [],
    }),
  ),
  { processors: [combat, field] },
)
