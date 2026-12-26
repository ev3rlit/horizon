import { token } from '../campaign/types'
import type { Animal } from '../cards'
import type { Encounter, EditChoice, Member, Seat, Travel } from '../campaign/types'
import { compileMember, initialMember, validateEdits } from '../content/animals'
import { passives } from '../grimoire'
import { springs } from '../content/springs'
import { wildlife } from '../content/wild'
import { scenario } from './catalog'
import type { Sortie, Unit } from './types'

export type Practice = { layout: NonNullable<Sortie['layout']>; draft?: Member }
export function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  return value
}
// Inputs can come from a JSON store that doesn't preserve object key order.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(
      ([k, v]) => Object.hasOwn(b, k) && same(v, (b as Record<string, unknown>)[k]),
    )
  )
}
function seats(selection: readonly Seat[], practice: boolean, owned: readonly number[]) {
  if (
    !Array.isArray(selection) ||
    selection.length < 1 ||
    selection.length > 3 ||
    (!practice && selection.length !== 3)
  )
    throw Error('party.size')
  if (selection.some((s) => !owned.includes(s?.member))) throw Error('party.unknown')
  if (new Set(selection.map((s) => s.member)).size !== selection.length) throw Error('party.duplicate')
  if (
    selection.some((s) => !['FL', 'FC', 'FR', 'BL', 'BC', 'BR'].includes(s.cell)) ||
    new Set(selection.map((s) => s.cell)).size !== selection.length
  )
    throw Error('party.cell')
}
function ally(m: Member, level: number, seat: Seat, local: number): Unit {
  const { stats, spell } = compileMember(m, level)
  const z = seat.cell[1] === 'L' ? -144 : seat.cell[1] === 'R' ? 144 : 0
  return {
    key: 'ally/' + m.id,
    member: m.id,
    local,
    side: 'dawn',
    name: m.name,
    skill: m.skill,
    passive: m.passive,
    pact: m.pact,
    species: m.species,
    coat: m.coat,
    look: m.look,
    gear: m.gear,
    stats,
    spell,
    x: seat.cell[0] === 'F' ? -150 : -290,
    z,
    lane: z,
    behavior: 'auto',
  }
}

/** Copy all combat data. Neither a new nickname nor a new request changes the RNG stream. */
export function prepareSortie(
  travel: Pick<Travel, 'trip' | 'seed' | 'xp' | 'members' | 'learned'>,
  encounter: Encounter,
  selection: readonly Seat[],
  request: string,
  purpose: Sortie['purpose'] = 'story',
  practice?: Practice,
): Sortie {
  const training = purpose === 'practice'
  seats(
    selection,
    training,
    travel.members.map((m) => m.id),
  )
  const layout = training ? (practice?.layout ?? 'line') : undefined
  const { limit, foes, quest, goal, actions } = scenario(encounter, layout, purpose)
  const level = Math.min(12, 1 + Math.floor(travel.xp / 100))
  const allies = selection.map((seat, i) => {
    const m =
      training && practice?.draft?.id === seat.member
        ? practice.draft
        : travel.members.find((t) => t.id === seat.member)!
    const own = initialMember(m.id)
    if (
      (m.passive !== own.passive && !travel.learned.includes(m.passive)) ||
      (m.pact && !travel.learned.includes(m.pact))
    )
      throw Error('edit.locked')
    validateEdits(m, level, travel.learned)
    return ally(m, level, seat, i)
  })
  const input: Sortie = {
    v: 1,
    rules: 1,
    content: 1,
    trip: travel.trip,
    attempt: travel.trip + '/attempt/' + request,
    purpose,
    quest: purpose === 'story' ? quest : null,
    encounter,
    seed: travel.seed,
    limit,
    lineup: [...selection],
    units: [...allies, ...foes],
    actions,
    goal,
    ...(layout ? { layout } : {}),
  }
  validateSortie(input)
  return freeze(structuredClone(input))
}
export function animalFor(u: Unit): Animal {
  return {
    name: u.name,
    id: u.local,
    stats: u.stats,
    spell: u.spell,
    skill: u.skill,
    passive: u.passive,
    appearance: { species: u.species, coat: u.coat },
    ...(u.pact ? { pact: u.pact } : {}),
  }
}
// Recover the ordered graph from a frozen spell. Validate using the same content
// revision, without consulting the player's current members or unlocked choices.
function checkAlly(u: Unit, seat: Seat, index: number): number {
  const base = initialMember(seat.member)
  if (
    typeof u.name !== 'string' ||
    !u.name.trim() ||
    u.name.trim().normalize('NFC') !== u.name ||
    /\p{Cc}/u.test(u.name) ||
    [...u.name].length > 12 ||
    !Object.hasOwn(passives, u.passive) ||
    (u.passive !== base.passive &&
      !['counter', 'recharge', 'cleanse', 'guardian', 'rewind'].includes(u.passive) &&
      !springs.some((s) => s.passive === u.passive) &&
      !wildlife.some((w) => w.passive === u.passive)) ||
    ![null, 'stride'].includes(u.pact) ||
    ![null, 'scarf', 'bell', 'knot'].includes(u.gear) ||
    ![null, 'brooch', 'saddle', 'keeperBell'].includes(u.look) ||
    !Array.isArray(u.spell) ||
    u.spell.length > 4
  )
    throw Error('encounter.invalid')
  const edits: EditChoice[] = []
  for (const [i, node] of u.spell.entries()) {
    if (node.via)
      edits.push({
        id: String(i),
        tech: node.via.card as EditChoice['tech'],
        parent: node.via.parent ? String(node.via.parent) : 'root',
      })
    for (const part of [...node.parts, ...node.wraps])
      edits.push({
        id: part.card,
        tech: part.card as EditChoice['tech'],
        parent: i ? String(i) : 'root',
      })
  }
  const member = {
    ...base,
    name: u.name,
    passive: u.passive,
    edits,
    gear: u.gear,
    pact: u.pact,
    look: u.look,
  }
  const level = 1 + (u.stats.health - compileMember({ ...member, edits: [] }, 1).stats.health) / 4
  if (!same(ally(member, level, seat, index), u)) throw Error('encounter.invalid')
  return level
}
const sortieKeys = new Set<keyof Sortie>([
  'v',
  'rules',
  'content',
  'trip',
  'attempt',
  'purpose',
  'quest',
  'encounter',
  'seed',
  'limit',
  'lineup',
  'units',
  'actions',
  'goal',
  'layout',
])
export function validateSortie(input: Sortie) {
  if (input?.v !== 1 || input.rules !== 1 || input.content !== 1) throw Error('encounter.version')
  const training = input.purpose === 'practice'
  seats(input.lineup, training, [0, 1, 2, 3, 4, 5, 6])
  try {
    const { encounter, trip, purpose, seed, lineup, units, attempt, layout } = input
    if (!['mill', 'R1', 'R2', 'R3', 'R4', 'R5', 'practice'].includes(encounter))
      throw Error('encounter.invalid')
    const expected = scenario(encounter, layout, purpose)
    const gear = units.map((u) => u.gear).filter(Boolean)
    const looks = units.map((u) => u.look).filter(Boolean)
    const levels = lineup.map((seat, i) => checkAlly(units[i], seat, i))
    if (
      !['story', 'practice', 'rematch', 'wild'].includes(purpose) ||
      training !== (encounter === 'practice') ||
      (purpose === 'rematch' && encounter === 'mill') ||
      !token.safeParse(trip).success ||
      !attempt.startsWith(trip + '/attempt/') ||
      !token.safeParse(attempt.slice(trip.length + '/attempt/'.length)).success ||
      Object.keys(input).some((k) => !sortieKeys.has(k as keyof Sortie)) ||
      Object.hasOwn(input, 'layout') !== training ||
      lineup.some((s) => Object.keys(s).length !== 2) ||
      new Set(gear).size !== gear.length ||
      new Set(looks).size !== looks.length ||
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > 0xffffffff ||
      new Set(levels).size !== 1 ||
      (training ? !['line', 'pair', 'miss', 'charge'].includes(layout!) : layout !== undefined) ||
      input.quest !== (purpose === 'story' ? expected.quest : null) ||
      input.limit !== expected.limit ||
      !same(units.slice(lineup.length), expected.foes) ||
      !same(input.goal, expected.goal) ||
      !same(input.actions, expected.actions)
    )
      throw Error('encounter.invalid')
  } catch {
    throw Error('encounter.invalid')
  }
}
