import type { Passive } from '../grimoire'
import type { HabitatId } from '../habitats'

export type Spring = {
  id: string
  name: string
  region: HabitatId
  x: number
  z: number
  verb: '교감하기'
  passive: Passive
}

export const springs: Spring[] = [
  {
    id: 'bloom-farm',
    name: '거울꽃밭',
    region: 'farm',
    x: -10.2,
    z: 4.2,
    verb: '교감하기',
    passive: 'reflect',
  },
  {
    id: 'bloom-grassland',
    name: '벼락꽃밭',
    region: 'grassland',
    x: -6.7,
    z: 3.4,
    verb: '교감하기',
    passive: 'spite',
  },
  {
    id: 'bloom-riverside',
    name: '물결꽃밭',
    region: 'riverside',
    x: -7.1,
    z: -1.9,
    verb: '교감하기',
    passive: 'copy',
  },
]
