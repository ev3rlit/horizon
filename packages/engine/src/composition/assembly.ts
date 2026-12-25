import { checkGameTree } from './game-tree.js'
import { checkTree, sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { GamePart } from './dsl.js'
import {
  gameSchema,
  id,
  type Game,
  type Component,
  type Entity,
  type DataValue,
  type Values,
} from './schema.js'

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
  group: 'rules' | 'entities' | 'systems' | 'relations',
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

export function mergeDefinitions<T>(
  table: Record<string, T>,
  input: Record<string, T>,
  path: SourcePath,
) {
  for (const [name, definition] of Object.entries(input)) {
    if (Object.hasOwn(table, name) && !sameData(table[name], definition))
      throw new EngineFault(
        issue('composition.duplicate', {
          phase: 'validation',
          path: [...path, name],
          context: { id: name },
        }),
      )
    table[name] = definition
  }
}

/** A record contributes individual fields. A list (including a map's
 * key/value pairs) supplies one ordered value, never a patch by index. */
export function placementInputs() {
  type RecordValue = Record<string, DataValue>
  const values: RecordValue = {}
  const sources = new Map<string, SourcePath>()
  const replaced = new Map<string, SourcePath>()
  const edits: { item: Values; path: SourcePath }[] = []
  const record = (value: DataValue): value is RecordValue =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  function insert(
    dest: RecordValue,
    name: string,
    value: DataValue,
    key: string,
    path: SourcePath,
    edit: boolean,
  ) {
    const found = Object.hasOwn(dest, name)
    const before = dest[name]
    const previous = (edit ? replaced : sources).get(key)
    function fail(code: string, earlier?: SourcePath): never {
      throw new EngineFault(
        issue(code, { phase: 'validation', path, context: earlier ? { previous: earlier } : {} }),
      )
    }
    if (edit && !found) fail('field.missing')
    if (found && record(value) !== record(before)) fail('field.invalid', sources.get(key))
    if (record(value)) {
      const children = record(before) && found ? before : {}
      dest[name] = children
      for (const [child, nested] of Object.entries(value))
        insert(children, child, nested, key + '.' + child, [...path, child], edit)
    } else {
      if (found && (!edit || previous)) fail('field.duplicate', previous)
      dest[name] = value
      if (edit) replaced.set(key, path)
    }
    if (!edit) sources.set(key, path)
  }
  return {
    add(item: Values, path: SourcePath, edit = false) {
      checkTree(item)
      id.parse(item.component)
      if (edit) edits.push({ item, path })
      else insert(values, item.component, item.value, item.component, path, false)
    },
    resolve() {
      for (const { item, path } of edits)
        insert(values, item.component, item.value, item.component, path, true)
      return Object.keys(values).length ? { values } : {}
    },
  }
}

/** Standalone entities carry their dependencies to game() or spawn().
 * Intern them once, before resolving placement inputs. Never edit the caller's object. */
export function definitionsOf(game: Game) {
  const types = { ...game.types },
    templates = { ...game.templates }
  function register(item: Component, path: SourcePath): Component {
    if (item.kind !== 'data' || !item.schema) return item
    mergeDefinitions(types, { [item.id]: item.schema }, path)
    return { kind: item.kind, id: item.id, ...(item.port && { port: item.port }) }
  }
  function place({ templates: local, ...entity }: Entity, path: SourcePath): Entity {
    if (local) mergeDefinitions(templates, local, [...path, 'templates'])
    const inherited = new Set(Object.values(local ?? {}).flatMap((layer) => layer.components))
    const components = entity.components.flatMap((item, j) => {
      const part = register(item, [...path, 'components', j])
      // Endpoint clocks and directions belong to this placement.
      if (
        item.kind === 'data' &&
        item.schema &&
        !item.port &&
        inherited.has(item.id) &&
        !entity.omit?.includes(item.id)
      )
        return []
      return [part]
    })
    return { ...entity, components }
  }
  function build(entities: Entity[]): Game {
    return {
      ...game,
      entities,
      ...(Object.keys(types).length && { types }),
      ...(Object.keys(templates).length && { templates }),
    }
  }
  return { place, register, build, types, templates }
}

export function collectDefinitions(game: Game): Game {
  const definitions = definitionsOf(game)
  return definitions.build(game.entities.map((entity, i) => definitions.place(entity, ['entities', i])))
}

/** Traced and untraced assembly share insertion and replacement order. */
export function assembleGame(
  parts: readonly GamePart[],
  record?: (group: 'entities' | 'systems', index: number, part: number, local: number) => void,
  origins?: readonly number[],
): Game {
  const source: Game = { version: 1, entities: [], systems: [] }
  for (const [part, node] of parts.entries()) {
    if ('version' in node) {
      checkGameTree(node)
      const fragment = gameSchema.parse(node)
      if (fragment.types)
        mergeDefinitions((source.types ??= {}), fragment.types, ['parts', part, 'types'])
      if (fragment.functions)
        mergeDefinitions((source.functions ??= {}), fragment.functions, ['parts', part, 'functions'])
      if (fragment.templates)
        mergeDefinitions((source.templates ??= {}), fragment.templates, ['parts', part, 'templates'])
      if (record)
        for (const group of ['entities', 'systems'] as const)
          for (let i = 0; i < fragment[group].length; i++)
            record(group, source[group].length + i, part, i)
      for (const entity of fragment.entities) source.entities.push(entity)
      source.systems.push(...fragment.systems)
      if (fragment.catalog) {
        if (source.catalog && !sameData(source.catalog, fragment.catalog))
          throw new EngineFault(
            issue('catalog.conflict', { phase: 'compile', path: ['parts', part, 'catalog'] }),
          )
        source.catalog = fragment.catalog
      }
      if (fragment.processors) (source.processors ??= []).push(...fragment.processors)
      if (fragment.relationTypes) (source.relationTypes ??= []).push(...fragment.relationTypes)
      if (fragment.queries) (source.queries ??= []).push(...fragment.queries)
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
    } else if (node.kind === 'relationType') {
      ;(source.relationTypes ??= []).push(node)
    } else if (node.kind === 'query') {
      ;(source.queries ??= []).push(node)
    } else if (node.kind === 'system') {
      record?.('systems', source.systems.length, part, 0)
      source.systems.push(node)
    } else throw new TypeError('game에는 엔티티, 시스템, 게임 선언을 합성할 수 있습니다.')
  }
  checkGameTree(source)
  return collectDefinitions(gameSchema.parse(source))
}
