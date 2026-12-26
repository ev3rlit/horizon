import { initialMember } from '../content/animals'
import {
  angles,
  crossing,
  escort,
  availableQuests,
  questProgress,
  questStarts,
  quests,
  radios,
  reported,
  signals,
  tracks,
  unlocked,
} from '../content/quests'
import { stories } from '../content/stories'
import { springs } from '../content/springs'
import { wildlife } from '../content/wild'
import { canReach, completed, escorted, places, spotsFor } from '../field/model'
import type { HabitatId } from '../habitats'
import { requireRule } from './rules'
import type { MemberId, QuestId, Travel } from './types'

const append = (items: string[], item: string) => {
  if (!items.includes(item)) items.push(item)
}
export const near = (t: Travel, id: string) => spotsFor(t).some((s) => s.id === id && canReach(t, s))
const atSign = (t: Travel) =>
  near(t, t.position.region === 'snowfield' ? 'shelter' : 'sign') && t.signs.includes(t.position.region)
const talking = (t: Travel, id: QuestId) =>
  near(t, 'sodam') || (radios.includes(id) && t.position.region === quests[id].region && atSign(t))

function offerStories(t: Travel) {
  for (const s of stories) {
    if (
      !t.seen.includes(s.spots[0]) ||
      !t.members.some((m) => m.id === s.id) ||
      t.stories.some((m) => m.id === s.id)
    )
      continue
    t.stories.push({ id: s.id, step: 'offered', stage: 0 })
  }
}

function evidence(t: Travel) {
  if (!t.quest || t.step !== 'investigate') return
  const q = quests[t.quest]
  if (!q.encounter) return
  t.clues = q.clues.filter((id) => t.seen.includes(id))
  if (t.clues.length >= (q.id === 'Q01' ? 1 : q.clues.length)) t.step = 'ready'
}

export function discover(t: Travel, id: string) {
  requireRule(!wildlife.some((w) => w.id === id), 'result.invalid')
  requireRule(near(t, id), 'field.range')
  append(t.seen, id)
  const spring = springs.find((s) => s.id === id && s.region === t.position.region)
  if (spring) append(t.learned, spring.passive)
  if (id === 'sign' || id === 'shelter') append(t.signs, t.position.region)
  offerStories(t)
  evidence(t)
}

// Paused entries contain only local progress. Ownership, exploration and
// encounter outcomes belong to the trip and cannot be rolled back by refocusing.
function switchQuest(t: Travel, next: NonNullable<Travel['paused']>[number] | null) {
  const id = next?.quest ?? null
  requireRule(t.quest !== id, 'quest.active')
  t.paused = (t.paused ?? []).filter((q) => q.quest !== id)
  if (t.quest && t.step !== 'idle') {
    t.paused.push({ quest: t.quest, step: t.step, clues: t.clues, puzzle: t.puzzle })
  }
  t.quest = t.tracked = id
  t.step = next?.step ?? 'idle'
  t.clues = next?.clues ?? []
  t.puzzle = next?.puzzle ?? null
  evidence(t)
}

export function focus(t: Travel, id: QuestId | null) {
  const next = id === null ? null : questProgress(t, id)
  requireRule(next !== undefined, 'quest.order')
  switchQuest(t, next)
}

export function accept(t: Travel, id: QuestId) {
  requireRule(t.quest !== id, 'quest.active')
  requireRule(
    availableQuests(t).some((q) => q.id === id),
    'quest.order',
  )
  requireRule(
    near(t, 'sodam') ||
      (quests[id].region === t.position.region &&
        (atSign(t) || questStarts[id].some((spot) => near(t, spot)))),
    'field.range',
  )
  switchQuest(
    t,
    questProgress(t, id) ?? {
      quest: id,
      step: 'investigate',
      clues: [],
      puzzle: quests[id].encounter ? null : { id, values: [] },
    },
  )
}

export function report(t: Travel, id: QuestId) {
  requireRule(!reported(t, id), 'report.duplicate')
  requireRule(t.quest === id && t.step === 'report', 'quest.step')
  requireRule(talking(t, id), 'report.place')
  const q = quests[id]
  if (q.tech) t.learned.push(q.tech)
  if (q.join !== null) t.members.push(initialMember(q.join))
  if (id === 'Q11') {
    t.owned.push('keeperBell')
    t.ending = 'parade'
  }
  offerStories(t)
  t.quest = null
  t.step = 'idle'
  t.clues = []
  t.puzzle = null
  t.tracked = null
}

export function puzzleSolved(id: QuestId, values: string[]) {
  const matches = (answer: string[]) =>
    values.length === answer.length && answer.every((x, i) => values[i] === x)
  switch (id) {
    case 'Q03':
      return matches(crossing)
    case 'Q05':
      return matches(['post', 'red'])
    case 'Q07':
      return matches(angles)
    case 'Q09':
      return matches(tracks)
    case 'Q10':
      return matches(escort)
    case 'Q11':
      return Object.entries(signals).every(([q, group]) => values.includes(q + ':' + group))
    default:
      return false
  }
}

function sequence(values: string[], answer: string[], value: string) {
  requireRule(value === answer[values.length], 'puzzle.hint')
  values.push(value)
}

function solve(t: Travel, spot: string, choice?: string) {
  const puzzle = t.puzzle
  requireRule(
    puzzle && t.quest === puzzle.id && quests[puzzle.id].region === t.position.region,
    'quest.step',
  )
  const { id, values: v } = puzzle
  switch (id) {
    case 'Q03':
      if (spot === 'knots') {
        requireRule(choice === 'outer' || choice === 'inner', 'puzzle.input')
        sequence(v, crossing, choice)
      } else {
        requireRule(['left', 'right'].includes(spot) && choice === undefined, 'puzzle.input')
        sequence(v, crossing, spot)
      }
      break
    case 'Q05':
      requireRule(['post', 'dry', 'red'].includes(spot) && choice === undefined, 'puzzle.input')
      sequence(v, ['post', 'red'], spot)
      break
    case 'Q07':
      requireRule(choice === undefined, 'puzzle.input')
      if (spot === 'well') {
        if (!v.length) v.push('0', '0', '0')
      } else {
        requireRule(/^panel[123]$/.test(spot), 'puzzle.input')
        requireRule(v.length === 3, 'quest.step')
        const i = Number(spot.at(-1)) - 1
        v[i] = String((Number(v[i]) + 1) % 4)
      }
      break
    case 'Q09':
      if (spot === 'shelter' && choice === undefined) {
        if (!v.length) v.push('', '', '')
      } else {
        requireRule(
          /^print[123]$/.test(spot) && (choice === 'rabbit' || choice === 'sheep'),
          'puzzle.input',
        )
        requireRule(v.length === 3, 'quest.step')
        const i = Number(spot.at(-1)) - 1
        requireRule(choice === tracks[i], 'puzzle.hint')
        v[i] = choice
      }
      break
    case 'Q10':
      requireRule(t.step === 'after' && escort.includes(spot) && choice === undefined, 'quest.step')
      requireRule(
        spotsFor(t).some((s) => s.id === spot && escorted(t, s)),
        'escort.range',
      )
      sequence(v, escort, spot)
      break
    case 'Q11': {
      requireRule(
        spot === 'summit' && choice && /^(Q02|Q04|Q06|Q08|Q09|Q10):(home|danger)$/.test(choice),
        'puzzle.input',
      )
      const key = choice.slice(0, 3)
      requireRule(reported(t, key as QuestId), 'puzzle.input')
      const i = v.findIndex((x) => x.startsWith(key + ':'))
      if (i === -1) v.push(choice)
      else v[i] = choice
      break
    }
    default:
      requireRule(false, 'quest.step')
  }
  append(t.clues, spot)
  if (puzzleSolved(id, v)) t.step = 'report'
}

export function inspect(t: Travel, id: string, choice?: string) {
  discover(t, id)
  const common = ['pen', 'mud', 'driver', 'tracks', 'fence', 'scarecrow', 'sign', 'sodam'].includes(id)
  if (!common && t.puzzle && (t.step === 'investigate' || t.step === 'after'))
    return solve(t, id, choice)
  requireRule(choice === undefined, 'puzzle.input')
  if (t.quest && t.step === 'after' && quests[t.quest].after === id) {
    append(t.clues, id)
    t.step = 'report'
    return
  }
  requireRule(common, 'quest.step')
}

export function story(t: Travel, member: MemberId, spot: string, choice?: string) {
  const s = stories.find((s) => s.id === member)
  requireRule(
    s &&
      t.members.some((m) => m.id === member) &&
      t.position.region === s.region &&
      !completed(t, member),
    'story.locked',
  )
  requireRule(near(t, spot), 'field.range')
  append(t.seen, spot)
  offerStories(t)
  const entry = t.stories.find((m) => m.id === member)
  requireRule(entry && s.spots[entry.stage] === spot, 'story.locked')
  if (member === 2) {
    requireRule(choice && ['stone', 'metal', 'wood'].includes(choice), 'puzzle.input')
    requireRule(choice === 'wood', 'puzzle.hint')
  }
  entry.stage++
  entry.step = entry.stage === s.spots.length ? 'done' : 'started'
}

export function travel(t: Travel, region: HabitatId) {
  requireRule(unlocked(t, region), 'route.locked')
  const registered = t.signs.includes(region)
  const passage = region === 'woodland' && completed(t, 5) && near(t, 'arrow2')
  const summit =
    region === 'snowfield' && t.position.region === region && reported(t, 'Q10') && near(t, 'shelter')
  requireRule(region === 'farm' || registered || near(t, 'exit') || passage || summit, 'route.locked')
  const rescue = questProgress(t, 'Q10')
  const saved =
    rescue?.step === 'after' && region === 'snowfield' ? (rescue.puzzle?.values.at(-1) ?? 'R5') : null
  const destination =
    saved ??
    (summit
      ? 'R5'
      : passage
        ? 'post'
        : registered && region !== 'farm'
          ? region === 'snowfield'
            ? 'shelter'
            : 'sign'
          : null)
  const arrival = places[region].find((s) => s.id === destination)
  t.position = { region, x: arrival?.x ?? (region === 'farm' ? -8 : -9), z: arrival?.z ?? 0, facing: 0 }
}
