import { checkTree } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { GamePart } from './dsl.js'
import { gameSchema, type Game } from './schema.js'

export function conflict(
  reason: 'duplicate' | 'missing' | 'ambiguous',
  group: 'entities' | 'systems' | 'rules' | 'components' | 'relations' | 'sections',
  id: string,
  part: number,
  entity?: string,
  nested: SourcePath = [],
): never {
  const name = entity ? entity + (group === 'rules' ? '#' : '.') + id : id
  const message =
    reason === 'missing'
      ? '교체할 선언이 없습니다.'
      : reason === 'ambiguous'
        ? '중복 선언입니다.'
        : group === 'rules'
          ? '중복 규칙입니다.'
          : '중복 선언입니다. override를 사용하세요.'
  throw new EngineFault(
    issue('composition.' + reason, {
      phase: 'validation',
      path: ['parts', part, ...nested, ...(reason === 'duplicate' ? [] : ['item']), 'id'],
      context: { group, id, ...(entity !== undefined && { entity }) },
      message: name + ' · ' + message,
    }),
  )
}
export function replaceById<T extends { id?: string }>(
  items: T[],
  item: T & { id: string },
  group: 'rules' | 'entities' | 'systems',
  part: number,
  entity?: string,
) {
  const matches = (candidate: T) => candidate.id === item.id
  const index = items.findIndex(matches)
  if (index < 0) conflict('missing', group, item.id, part, entity)
  if (items.findLastIndex(matches) !== index) conflict('ambiguous', group, item.id, part, entity)
  items[index] = item
  return index
}

/** Domain, network and world declarations interleave game fragments with
 * other kinds. Preserve their original flat indices for conflict reports. */
export function gameFragments() {
  const parts: GamePart[] = []
  const origins: number[] = []
  return {
    get length() {
      return parts.length
    },
    add(index: number, part: GamePart) {
      parts.push(part)
      origins.push(index)
    },
    build: () => assembleGame(parts, undefined, origins),
  }
}

/** Both traced and untraced assembly must use the exact same insertion and
 * replacement order. No source metadata enters the serialized game. */
export function assembleGame(
  parts: readonly GamePart[],
  record?: (group: 'entities' | 'systems', index: number, part: number, local: number) => void,
  origins?: readonly number[],
): Game {
  const source: Game = { version: 1, entities: [], systems: [] }
  for (const [part, node] of parts.entries()) {
    if ('version' in node) {
      checkTree(node)
      const fragment = gameSchema.parse(node)
      if (record)
        for (const group of ['entities', 'systems'] as const)
          for (let i = 0; i < fragment[group].length; i++)
            record(group, source[group].length + i, part, i)
      source.entities.push(...fragment.entities)
      source.systems.push(...fragment.systems)
    } else if (node.kind === 'override') {
      if (node.item.kind === 'entity') {
        const index = replaceById(source.entities, node.item, 'entities', origins?.[part] ?? part)
        record?.('entities', index, part, 0)
      } else if (node.item.kind === 'system') {
        const index = replaceById(source.systems, node.item, 'systems', origins?.[part] ?? part)
        record?.('systems', index, part, 0)
      } else throw new TypeError('game에서는 엔티티나 시스템만 교체할 수 있습니다.')
    } else if (node.kind === 'entity') {
      record?.('entities', source.entities.length, part, 0)
      source.entities.push(node)
    } else if (node.kind === 'system') {
      record?.('systems', source.systems.length, part, 0)
      source.systems.push(node)
    } else throw new TypeError('game에는 엔티티, 시스템, 게임 선언을 합성할 수 있습니다.')
  }
  checkTree(source)
  return gameSchema.parse(source)
}
