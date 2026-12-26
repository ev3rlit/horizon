import type { Encounter, Member } from '../campaign/types'
import type { HabitatId } from '../habitats'
import type { Element, Form } from '../spell'

export type Wild = Pick<Member, 'name' | 'species' | 'coat' | 'skill' | 'passive'> & {
  id: `wild-${HabitatId}`
  region: HabitatId
  x: number
  z: number
  verb: '겨루기'
  encounter: Exclude<Encounter, 'practice'>
  form: Form
  element: Element
  health: number
  power: number
}

// Each encounter selects a familiar arena. The wild challenger has its own
// spell and reward, independent of that arena's quest and scripted boss.
export const wildlife: Wild[] = [
  {
    id: 'wild-farm',
    region: 'farm',
    x: 6.6,
    z: 3.65,
    verb: '겨루기',
    encounter: 'mill',
    name: '살구 토끼',
    species: 'rabbit',
    coat: 3,
    skill: 'trap',
    passive: 'shelter',
    form: 'projectile',
    element: 'bolt',
    health: 150,
    power: 12,
  },
  {
    id: 'wild-grassland',
    region: 'grassland',
    x: 1.5,
    z: -3.25,
    verb: '겨루기',
    encounter: 'R1',
    name: '바람 사슴',
    species: 'deer',
    coat: 2,
    skill: 'bless',
    passive: 'battery',
    form: 'projectile',
    element: 'wind',
    health: 192,
    power: 14,
  },
  {
    id: 'wild-riverside',
    region: 'riverside',
    x: 7,
    z: 3.8,
    verb: '겨루기',
    encounter: 'R2',
    name: '물안개 하마',
    species: 'hippo',
    coat: 2,
    skill: 'mist',
    passive: 'shatter',
    form: 'field',
    element: 'ice',
    health: 228,
    power: 14,
  },
  {
    id: 'wild-woodland',
    region: 'woodland',
    x: -2.35,
    z: 3.55,
    verb: '겨루기',
    encounter: 'R3',
    name: '단풍 고양이',
    species: 'cat',
    coat: 1,
    skill: 'mirror',
    passive: 'theft',
    form: 'orb',
    element: 'gravity',
    health: 235,
    power: 15,
  },
  {
    id: 'wild-desert',
    region: 'desert',
    x: 5,
    z: 3.65,
    verb: '겨루기',
    encounter: 'R4',
    name: '노을 낙타',
    species: 'camel',
    coat: 2,
    skill: 'meteor',
    passive: 'bloom',
    form: 'field',
    element: 'fire',
    health: 264,
    power: 16,
  },
  {
    id: 'wild-snowfield',
    region: 'snowfield',
    x: 3.35,
    z: -3.65,
    verb: '겨루기',
    encounter: 'R5',
    name: '서리 라마',
    species: 'llama',
    coat: 0,
    skill: 'morph',
    passive: 'mercy',
    form: 'beam',
    element: 'light',
    health: 294,
    power: 16,
  },
]

export function wildAt(encounter: Encounter) {
  const animal = wildlife.find((w) => w.encounter === encounter)
  if (!animal) throw Error('encounter.invalid')
  return animal
}
