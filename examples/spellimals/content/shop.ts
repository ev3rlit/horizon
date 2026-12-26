import type { QuestId } from '../campaign/types'

export type Product = { id: string; name: string; price: number; unlock: QuestId; effect: string }
export const products: Product[] = [
  { id: 'scarf', name: '누비 목도리', price: 15, unlock: 'Q01', effect: '최대 체력 +8' },
  { id: 'bell', name: '물레 방울', price: 25, unlock: 'Q02', effect: '에너지 최대치 +6' },
  { id: 'knot', name: '나루 매듭', price: 40, unlock: 'Q04', effect: '위력 +2 · 최대 체력 −8' },
  { id: 'brooch', name: '단풍 브로치', price: 50, unlock: 'Q06', effect: '나뭇잎 외형' },
  { id: 'saddle', name: '별빛 안장보', price: 60, unlock: 'Q08', effect: '별무늬 외형' },
]
