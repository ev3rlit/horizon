import { cards, type Animal } from '../cards'
import type { Member, MemberId, EditChoice } from '../campaign/types'
import { casting } from '../grimoire'
import { compatible, define, placeEdit, type Element, type Form, type Spell } from '../spell'

function companion(
  name: string,
  species: Member['species'],
  coat: number,
  form: Form,
  element: Element,
  health: number,
  mana: number,
  power: number,
  pace: number,
  resist: number,
  haste: number,
  skill: Member['skill'],
  passive: Member['passive'],
) {
  return {
    name,
    species,
    coat,
    form,
    element,
    stats: { health, mana, power, pace, resist, haste },
    skill,
    passive,
  }
}
const roster = {
  0: companion('식빵', 'rabbit', 1, 'projectile', 'ice', 120, 48, 12, 42, 6, 3, 'meteor', 'shelter'),
  1: companion('곶감', 'hippo', 1, 'orb', 'fire', 140, 50, 13, 36, 9, 2, 'spring', 'battery'),
  2: companion('인절미', 'sheep', 0, 'shield', 'bolt', 128, 54, 11, 39, 8, 3, 'dome', 'mercy'),
  3: companion('찐빵', 'llama', 3, 'beam', 'wind', 124, 48, 14, 36, 8, 3, 'hasteAura', 'battery'),
  4: companion('모찌', 'cat', 2, 'orb', 'gravity', 120, 56, 13, 44, 5, 3, 'well', 'reflect'),
  5: companion('보리', 'deer', 1, 'projectile', 'light', 116, 52, 12, 46, 5, 4, 'bless', 'shelter'),
  6: companion('밤톨', 'camel', 1, 'field', 'venom', 136, 48, 13, 35, 10, 2, 'bond', 'bloom'),
}
export function initialMember(id: MemberId): Member {
  if (!Object.hasOwn(roster, id)) throw Error('party.unknown')
  const { name, species, coat, skill, passive } = roster[id]
  return { id, name, species, coat, skill, passive, pact: null, edits: [], gear: null, look: null }
}
export function editCapacity(level: number) {
  return Number(level >= 2) + Number(level >= 5) + Number(level >= 9)
}
const available = ['split', 'pierce', 'echo', 'nova']
function assemble({ id, edits }: Member, level: number, learned: readonly string[]): Spell {
  const base = roster[id]
  if (edits.some((e) => !available.includes(e.tech) || !learned.includes(e.tech)))
    throw Error('edit.locked')
  if (
    new Set(edits.map((e) => e.tech)).size !== edits.length ||
    new Set(edits.map((e) => e.id)).size !== edits.length ||
    edits.some((e) => !e.id || e.id === 'root')
  )
    throw Error('edit.duplicate')
  const nodes = new Map([['root', 0]])
  for (const e of edits) {
    if (!nodes.has(e.parent)) throw Error('edit.parent')
    if (e.tech === 'split' || e.tech === 'nova') nodes.set(e.id, nodes.size)
  }
  let spell = define(base.form, base.element)
  for (const e of edits) {
    const action = cards.get(e.tech)?.action
    const index = nodes.get(e.parent)!
    const parent = spell[index]
    if (
      action?.kind !== 'edit' ||
      !compatible(spell, action.change).includes(index) ||
      (e.tech === 'split' && !['projectile', 'orb'].includes(parent.form))
    )
      throw Error('edit.incompatible')
    const element =
      e.tech === 'split'
        ? parent.element === 'bolt'
          ? 'light'
          : 'bolt'
        : parent.element === 'venom'
          ? 'gravity'
          : 'venom'
    spell = placeEdit(
      spell,
      action.change,
      { card: e.tech, round: 0 },
      index,
      element,
      parent.parts.length,
    )
  }
  if (edits.length > editCapacity(level)) throw Error('edit.capacity')
  return spell
}
export function validateEdits(member: Member, level: number, learned: readonly string[]) {
  assemble(member, level, learned)
}
export function removeEdit(edits: readonly EditChoice[], id: string) {
  const removed = new Set([id])
  return edits.filter((e) => {
    if (removed.has(e.parent)) removed.add(e.id)
    return !removed.has(e.id)
  })
}
export function compileMember(member: Member, level: number): Animal {
  if (!Number.isInteger(level) || level < 1 || level > 12) throw Error('encounter.invalid')
  const { id, name, skill, passive, pact, gear, species, coat } = member
  const stats = { ...roster[id].stats }
  stats.health += 4 * (level - 1)
  stats.power += Math.floor((level - 1) / 2)
  if (gear === 'scarf') stats.health += 8
  if (gear === 'bell') stats.mana += 6
  if (gear === 'knot') {
    stats.power += 2
    stats.health -= 8
  }
  const animal: Animal = {
    id,
    name,
    skill,
    passive,
    ...(pact ? { pact } : {}),
    stats,
    appearance: { species, coat },
    spell: assemble(member, level, available),
  }
  stats.mana = Math.max(stats.mana, casting(animal).mana)
  return animal
}
