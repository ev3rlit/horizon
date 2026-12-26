import type { Animal, Side } from './cards'
import type { Form } from './spell'

// What an animal looks and moves like. The rules never read this file: a
// campaign appearance is fixed. Demo animals inherit their form, id and side.
export type SpeciesId = 'llama' | 'rabbit' | 'deer' | 'hippo' | 'camel' | 'sheep' | 'cat'
type Tint = readonly [number, number, number]
export type Species = {
  name: string
  latin: string
  gait: 'walk' | 'hop' | 'waddle'
  size: number
  /** Strands across one unit. Zero is bare skin. */
  strands: number
  stiffness: number
  /** Length of the hair compared with the sculpted coat. */
  nap: number
  graze: number
  coats: readonly Tint[]
  spots?: true
  call: 'hum' | 'thump' | 'bark' | 'grunt' | 'groan' | 'bleat' | 'meow'
  note: string
}
export const species: Record<SpeciesId, Species> = {
  llama: {
    name: '라마',
    latin: 'Lama glama',
    gait: 'walk',
    size: 0.96,
    strands: 30,
    stiffness: 0.55,
    nap: 1,
    graze: 1.55,
    coats: [[1, 1, 1], [0.78, 0.6, 0.45], [0.5, 0.47, 0.47], [1, 0.9, 0.76]],
    call: 'hum',
    note: '털 상태와 관계없이 고출력 레이저를 발사한다.',
  },
  rabbit: {
    name: '토끼',
    latin: 'Oryctolagus cuniculus',
    gait: 'hop',
    size: 1.12,
    strands: 40,
    stiffness: 0.7,
    nap: 0.9,
    graze: 0.42,
    coats: [[1, 1, 1], [1.45, 1.6, 1.85], [0.62, 0.66, 0.74], [1.12, 0.86, 0.66]],
    call: 'thump',
    note: '깡충 뛰며 작고 빠른 에너지 탄을 쏜다.',
  },
  deer: {
    name: '사슴',
    latin: 'Cervus nippon',
    gait: 'walk',
    size: 0.95,
    strands: 46,
    stiffness: 0.85,
    nap: 0.8,
    graze: 1.45,
    coats: [[1, 1, 1], [0.8, 0.74, 0.7], [1.12, 1.05, 0.9]],
    spots: true,
    call: 'bark',
    note: '고개를 들고 잠시 멈춘 뒤 탄을 정확히 보낸다.',
  },
  hippo: {
    name: '하마',
    latin: 'Hippopotamus amphibius',
    gait: 'waddle',
    size: 1.32,
    strands: 0,
    stiffness: 1,
    nap: 1,
    graze: 0.5,
    coats: [[1, 1, 1], [0.86, 0.82, 0.9], [1.08, 0.98, 0.94]],
    call: 'grunt',
    note: '털은 거의 없다. 무거운 구체를 천천히 밀어 보낸다.',
  },
  camel: {
    name: '쌍봉낙타',
    latin: 'Camelus bactrianus',
    gait: 'walk',
    size: 0.98,
    strands: 32,
    stiffness: 0.6,
    nap: 0.85,
    graze: 1.75,
    coats: [[1, 1, 1], [0.78, 0.72, 0.68], [1.16, 1.12, 1.06]],
    call: 'groan',
    note: '서두르지 않는다. 적의 발밑에 에너지장을 연다.',
  },
  sheep: {
    name: '양',
    latin: 'Ovis aries',
    gait: 'walk',
    size: 1.2,
    strands: 22,
    stiffness: 0.9,
    nap: 1,
    graze: 0.95,
    coats: [[1, 1, 1], [0.93, 0.86, 0.74], [0.56, 0.5, 0.47]],
    call: 'bleat',
    note: '두꺼운 양털 위로 투명한 보호막을 두른다.',
  },
  cat: {
    name: '고양이',
    latin: 'Felis catus',
    gait: 'walk',
    size: 1.24,
    strands: 38,
    stiffness: 0.5,
    nap: 0.58,
    graze: 0.35,
    coats: [[1, 1, 1], [1.32, 0.98, 0.66], [0.5, 0.48, 0.5], [1.4, 1.38, 1.34]],
    call: 'meow',
    note: '관심 없는 얼굴로 구체를 굴린다.',
  },
}
export const herd: Record<Form, readonly SpeciesId[]> = {
  beam: ['llama'],
  projectile: ['rabbit', 'deer'],
  orb: ['hippo', 'cat'],
  field: ['camel'],
  shield: ['sheep'],
}
export function speciesOf(animal: Animal, side: Side): SpeciesId {
  if (animal.appearance) return animal.appearance.species
  const kin = herd[animal.spell[0].form]
  return kin[(Math.floor(animal.id / 5) + (side === 'dusk' ? 1 : 0)) % kin.length]
}
export function coatOf(animal: Animal, side: Side) {
  if (animal.appearance) return animal.appearance.coat
  const { coats } = species[speciesOf(animal, side)]
  let h = side === 'dawn' ? 1 : 2
  for (const key of animal.name) h = (h * 31 + key.codePointAt(0)!) >>> 0
  return h % coats.length
}
