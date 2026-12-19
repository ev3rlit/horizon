import { checkTree } from '../declarations.js'
import type { GamePart } from './dsl.js'
import { gameSchema, type Game } from './schema.js'

export function replaceById<T extends { id?: string }>(items: T[], item: T & { id: string }) {
  const matches = (candidate: T) => candidate.id === item.id
  const index = items.findIndex(matches)
  if (index < 0) throw new Error(item.id + ' · 교체할 선언이 없습니다.')
  if (items.findLastIndex(matches) !== index) throw new Error(item.id + ' · 중복 선언입니다.')
  items[index] = item
  return index
}

/** Both traced and untraced assembly must use the exact same insertion and
 * replacement order. No source metadata enters the serialized game. */
export function assembleGame(
  parts: readonly GamePart[],
  record?: (group: 'entities' | 'systems', index: number, part: number) => void,
): Game {
  const source: Game = { version: 1, entities: [], systems: [] }
  for (const [part, node] of parts.entries()) {
    if ('version' in node) {
      checkTree(node)
      const fragment = gameSchema.parse(node)
      if (record)
        for (const group of ['entities', 'systems'] as const)
          for (let i = 0; i < fragment[group].length; i++) record(group, source[group].length + i, part)
      source.entities.push(...fragment.entities)
      source.systems.push(...fragment.systems)
    } else if (node.kind === 'override') {
      if (node.item.kind === 'entity') {
        const index = replaceById(source.entities, node.item)
        record?.('entities', index, part)
      } else if (node.item.kind === 'system') {
        const index = replaceById(source.systems, node.item)
        record?.('systems', index, part)
      } else throw new TypeError('game에서는 엔티티나 시스템만 교체할 수 있습니다.')
    } else if (node.kind === 'entity') {
      record?.('entities', source.entities.length, part)
      source.entities.push(node)
    } else if (node.kind === 'system') {
      record?.('systems', source.systems.length, part)
      source.systems.push(node)
    } else throw new TypeError('game에는 엔티티, 시스템, 게임 선언을 합성할 수 있습니다.')
  }
  checkTree(source)
  return gameSchema.parse(source)
}
