import { message, messageRef } from '../../packages/engine/src/localization/index.js'

export const sword = {
  kind: 'item',
  id: 'iron_sword',
  name: '철검',
  description: '대장간에서 벼린 한손검.',
  tags: ['weapon'],
  icon: 'iron_sword',
}
export const inventoryTree = [
  {
    kind: 'panel',
    id: 'inventory',
    anchor: 'top-left',
    width: 720,
    gap: 8,
    padding: 4,
    children: [
      {
        kind: 'text',
        id: 'itemName',
        value: messageRef(sword.id, 'name'),
        weight: 'bold',
        align: 'center',
        announce: 'polite',
      },
      {
        kind: 'text',
        id: 'remaining',
        value: message('남은 아이템 {count}개', { count: 'count' }),
        tone: 'secondary',
        align: 'center',
        announce: 'polite',
      },
      {
        kind: 'button',
        id: 'equip',
        label: '장착',
        command: 'equip',
        tone: 'accent',
        children: [
          {
            kind: 'text',
            id: 'equipLabel',
            value: messageRef('equip', 'label'),
            weight: 'bold',
            align: 'center',
            tone: 'accent',
          },
        ],
      },
    ],
  },
]
export const catalogueSource = {
  package: 'forge',
  locale: 'ko-KR',
  file: 'examples/reactive-context/source.ts',
  objects: [sword, ...inventoryTree, { kind: 'subtitle', id: 'equipped', text: '철검을 장착했습니다.' }],
}
