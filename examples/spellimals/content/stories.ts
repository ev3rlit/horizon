import type { MemberId } from '../campaign/types'
import type { HabitatId } from '../habitats'

export type Story = { id: MemberId; name: string; region: HabitatId; spots: string[]; reward: string }
export const stories: Story[] = [
  {
    id: 0,
    name: '토끼 길',
    region: 'farm',
    spots: ['gap', 'dirt1', 'dirt2', 'dirt3'],
    reward: '방앗간 지름길 개방',
  },
  {
    id: 1,
    name: '떠내려간 빨래',
    region: 'riverside',
    spots: ['line', 'near', 'far', 'middle'],
    reward: '빨랫줄에 걸린 수건들',
  },
  {
    id: 2,
    name: '조용한 방울',
    region: 'farm',
    spots: ['bead'],
    reward: '나무 방울 소리',
  },
  {
    id: 3,
    name: '네 마리의 그림',
    region: 'grassland',
    spots: ['fence', 'fence'],
    reward: '울타리에 새긴 네 마리',
  },
  {
    id: 4,
    name: '부치지 못한 편지',
    region: 'woodland',
    spots: ['post', 'house'],
    reward: '편지 배달 완료',
  },
  {
    id: 5,
    name: '물에 비친 이정표',
    region: 'riverside',
    spots: ['arrow1', 'arrow2'],
    reward: '나루와 우체국 사이 샛길 개방',
  },
  {
    id: 6,
    name: '그늘 한 뼘',
    region: 'desert',
    spots: ['cart', 'well'],
    reward: '목장에 사막 무늬 천막 설치',
  },
]
