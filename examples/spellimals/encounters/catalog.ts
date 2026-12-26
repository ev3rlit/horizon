import type { Encounter, MemberId, QuestId } from '../campaign/types'
import { compileMember, initialMember } from '../content/animals'
import { wildAt } from '../content/wild'
import { define } from '../spell'
import type { Action, Sortie, Unit } from './types'

type Raid = Exclude<Encounter, 'practice' | 'mill'>
const raids: Record<
  Raid,
  {
    quest: QuestId
    member: MemberId
    hp: number
    limit: number
    poke: number
    first: number
    period: number
    wind: number
    kind: Action['kind']
    effect: Action['effect']
  }
> = {
  R1: {
    quest: 'Q02',
    member: 3,
    hp: 315,
    limit: 2700,
    poke: 12,
    first: 240,
    period: 960,
    wind: 120,
    kind: 'line',
    effect: { damage: 78 },
  },
  R2: {
    quest: 'Q04',
    member: 5,
    hp: 345,
    limit: 3000,
    poke: 14,
    first: 240,
    period: 720,
    wind: 90,
    kind: 'rush',
    effect: {
      damage: 36,
      escorts: [
        { key: 'foe/left', x: 380, z: 0 },
        { key: 'foe/right', x: 280, z: 0 },
      ],
    },
  },
  R3: {
    quest: 'Q06',
    member: 4,
    hp: 390,
    limit: 3000,
    poke: 16,
    first: 210,
    period: 660,
    wind: 48,
    kind: 'curse',
    effect: { damage: 0, shadow: 'foe/shadow', duration: 360 },
  },
  R4: {
    quest: 'Q08',
    member: 6,
    hp: 430,
    limit: 3300,
    poke: 18,
    first: 180,
    period: 540,
    wind: 108,
    kind: 'ring',
    effect: { damage: 52 },
  },
  R5: {
    quest: 'Q10',
    member: 5,
    hp: 500,
    limit: 3600,
    poke: 20,
    first: 240,
    period: 840,
    wind: 120,
    kind: 'line',
    effect: { damage: 66, echo: { after: 810, wind: 90, damage: 38 } },
  },
}
function rabbit(local: number, key: string, x: number, z: number, second: boolean): Unit {
  return {
    local,
    key: 'foe/' + key,
    side: 'dusk',
    member: null,
    x,
    z,
    lane: z,
    gear: null,
    look: null,
    pact: null,
    behavior: 'auto',
    species: 'rabbit',
    name: second ? '설기' : '콩이',
    coat: second ? 2 : 0,
    skill: second ? 'bless' : 'trap',
    passive: second ? 'battery' : 'shelter',
    stats: {
      health: second ? 88 : 84,
      mana: second ? 40 : 38,
      power: 9,
      pace: second ? 40 : 42,
      resist: 4,
      haste: 2,
    },
    spell: define('projectile', second ? 'ice' : 'light'),
  }
}
function schedule(id: Raid, actor: string) {
  const { first, period, wind, limit, kind, effect, poke } = raids[id]
  const actions: Action[] = []
  const shape =
    kind === 'ring'
      ? { radius: 48 }
      : kind === 'line' || kind === 'rush'
        ? { length: 1050, width: 12 }
        : null
  for (let at = first; at + wind <= limit; at += period)
    actions.push({
      actor,
      id: id + '/' + kind + '/' + at,
      at,
      wind,
      kind,
      target: kind === 'ring' ? 'longest' : 'nearest',
      shape,
      effect: structuredClone(effect),
    })
  for (let at = 30; at + 30 <= limit; at += 150) {
    if (actions.some((a) => a.at <= at + 30 && a.at + a.wind >= at)) continue
    actions.push({
      actor,
      id: id + '/poke/' + at,
      at,
      wind: 30,
      kind: 'poke',
      target: 'nearest',
      shape: null,
      effect: { damage: poke },
    })
  }
  return actions.sort((a, b) => a.at - b.at)
}
type Scenario = Pick<Sortie, 'quest' | 'actions' | 'goal' | 'limit'> & { foes: Unit[] }
export function scenario(
  encounter: Encounter,
  layout?: Sortie['layout'],
  purpose?: Sortie['purpose'],
): Scenario {
  if (purpose === 'wild') {
    const { id, name, species, coat, skill, passive, form, element, health, power } = wildAt(encounter)
    const foe: Unit = {
      key: 'foe/' + id,
      local: 0,
      member: null,
      side: 'dusk',
      behavior: 'auto',
      name,
      species,
      coat,
      skill,
      passive,
      gear: null,
      look: null,
      pact: null,
      stats: { health, mana: 52, power, pace: 40, resist: 7, haste: 3 },
      spell: define(form, element),
      x: 184,
      z: 0,
      lane: 0,
    }
    return {
      foes: [foe],
      actions: [],
      quest: null,
      limit: 1800,
      goal: { kind: 'calm', targets: [foe.key] },
    }
  }
  if (encounter === 'practice') {
    const points =
      layout === 'line'
        ? [
            [110, 0],
            [240, 0],
            [370, 0],
          ]
        : layout === 'pair'
          ? [
              [200, -105],
              [200, 105],
            ]
          : [[184, 0]]
    const foes = points.map(([x, z], i) => {
      const target = rabbit(i, 'target' + i, x, z, false)
      target.name = '연습 인형 ' + (i + 1)
      target.stats.health = 1000
      target.behavior = layout === 'charge' ? 'script' : 'target'
      return target
    })
    const actions: Action[] =
      layout === 'charge'
        ? [
            {
              id: 'practice/line/120',
              at: 120,
              wind: 120,
              actor: foes[0].key,
              kind: 'line',
              target: 'nearest',
              shape: { length: 1050, width: 12 },
              effect: { damage: 12 },
            },
          ]
        : []
    return { foes, actions, quest: null, limit: 900, goal: { kind: 'practice' } }
  }
  if (encounter === 'mill') {
    const foes = [rabbit(0, 'millA', 186, -80, false), rabbit(1, 'millB', 186, 80, true)]
    return {
      foes,
      actions: [],
      quest: 'Q01',
      limit: 2100,
      goal: { kind: 'calm', targets: foes.map((f) => f.key) },
    }
  }
  const raid = raids[encounter]
  if (!raid) throw Error('encounter.invalid')
  const base = initialMember(raid.member)
  const { stats, spell } = compileMember(base, 1)
  const boss: Unit = {
    name: base.name,
    skill: base.skill,
    passive: base.passive,
    species: base.species,
    coat: base.coat,
    gear: null,
    look: null,
    pact: null,
    key: 'foe/' + encounter,
    member: raid.member,
    side: 'dusk',
    local: 0,
    stats: { ...stats, health: raid.hp },
    spell,
    x: 184,
    z: 0,
    lane: 0,
    behavior: 'script',
  }
  if (encounter === 'R5') Object.assign(boss, { name: '눈사슴 수호자', member: null, coat: 0 })
  const foes = [boss]
  if (encounter === 'R2') {
    const left = rabbit(1, 'left', 290, -144, false),
      right = rabbit(2, 'right', 290, 144, true)
    left.stats.health = right.stats.health = 94
    foes.push(left, right)
  }
  const targets = foes.map((f) => f.key)
  if (encounter === 'R3')
    foes.push({
      ...boss,
      key: 'foe/shadow',
      member: null,
      local: 1,
      name: '모찌의 그림자',
      x: 300,
      z: 144,
      lane: 144,
      stats: { ...stats, health: 90 },
    })
  return {
    foes,
    actions: schedule(encounter, boss.key),
    limit: raid.limit,
    quest: raid.quest,
    goal: { kind: 'calm', targets },
  }
}
