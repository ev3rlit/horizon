import { sameData } from '../declarations.js'
import type { SourcePath } from '../result.js'
import { CompositionError } from './calculation.js'
import { checkedData, checkedRecord, checkType, type DataScope } from './data.js'
import { executionOrder, DependencyCycle } from './graph.js'
import { columnOf, fieldAt } from './model.js'
import { Overlay, type Journal, type Table } from './tables.js'
import type { Count, DataValue, Entity, Game, RelationType, StoredType } from './schema.js'

export type Edge = {
  from: string
  relation: string
  to: string
  path: SourcePath
  fields?: Record<string, DataValue>
}
type End = 'from' | 'to'
const edgeKey = (entity: string, relation: string) => entity + '.' + relation
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function checkEnd(scope: DataScope, owner: string, requires: string[]) {
  return requires.every((name) => scope.members.has(owner + '.' + name))
}

type Links = Table<string, string>
type Stored = Pick<Table<string, { type: StoredType; value?: DataValue }>, 'get'>
type Indexes = {
  types: Map<string, RelationType>
  inverse: Map<string, string>
  origin: Map<string, SourcePath>
  outgoing: Table<string, Edge[]>
  incoming: Table<string, Edge[]>
  unique: Table<string, SourcePath>
  owners: Table<string, string[]>
  /** Untyped names have no declaration to enumerate them. */
  names: Set<string>
}

/** Both indexes refer to the same edges. Only a to-one endpoint can be
 * lowered into a scalar related() reference, even if a set currently has one row. */
export function linkRelations(
  game: Game,
  scope: DataScope,
  edges: Edge[],
  links: Links,
  stored: Stored,
) {
  const types = new Map<string, RelationType>()
  const inverse = new Map<string, string>()
  const outgoing = new Map<string, Edge[]>(),
    incoming = new Map<string, Edge[]>()
  const owners = new Map<string, string[]>()
  const origin = new Map<string, SourcePath>()
  const index = relationIndex(game, scope, links, stored, {
    types,
    inverse,
    origin,
    outgoing,
    incoming,
    unique: new Map(),
    owners,
    names: new Set(),
  })
  const { filterTerms } = index
  for (const [i, type] of (game.relationTypes ?? []).entries()) {
    const path = ['relationTypes', i]
    if (types.has(type.id) || inverse.has(type.id))
      throw new CompositionError([...path, 'id'], '중복 관계 타입 ' + type.id, 'relation.duplicate')
    types.set(type.id, type)
    origin.set(type.id, path)
    for (const [name, schema] of Object.entries(type.fields ?? {}))
      checkType(scope, schema, [...path, 'fields', name], 'data')
    if (type.inverse) {
      if (inverse.has(type.inverse) || types.has(type.inverse))
        throw new CompositionError(
          [...path, 'inverse'],
          '역방향 이름이 중복됩니다.',
          'relation.duplicate',
        )
      inverse.set(type.inverse, type.id)
    }
    for (const side of ['outgoing', 'incoming'] as const) {
      const limits = type[side]
      if (limits && (limits.min ?? 0) > (limits.max ?? Infinity))
        throw new CompositionError(
          [...path, side],
          '양립할 수 없는 관계 개수입니다.',
          'relation.cardinality',
        )
    }
    for (const [j, keys] of (type.unique ?? []).entries())
      for (const [k, key] of keys.entries())
        if (key !== 'source' && key !== 'target' && !Object.hasOwn(type.fields ?? {}, key))
          throw new CompositionError(
            [...path, 'unique', j, k],
            '알 수 없는 관계 키 ' + key,
            'relation.key',
          )
  }
  for (const edge of edges) index.connect(edge)
  try {
    executionOrder(owners)
  } catch (e) {
    if (e instanceof DependencyCycle)
      throw new CompositionError(
        edges.find((edge) => edge.to === e.cycle[0] && types.get(edge.relation)?.owned)?.path ?? [],
        e.message,
        'relation.cycle',
      )
    throw e
  }
  for (const type of types.values()) {
    const path = origin.get(type.id)!
    for (const [j, rule] of (type.constraints ?? []).entries()) {
      const at = [...path, 'constraints', j]
      if (rule.kind === 'requires') {
        if (!types.has(rule.relation))
          throw new CompositionError([...at, 'relation'], '알 수 없는 요구 관계입니다.', 'relation.type')
        continue
      }
      if (rule.kind === 'allows' && !Object.hasOwn(type.fields ?? {}, rule.key))
        throw new CompositionError([...at, 'key'], '알 수 없는 관계 키 ' + rule.key, 'relation.key')
      if (rule.kind === 'excludes') filterTerms(type, rule.where, [...at, 'where'], 'relation.key')
      const { type: asset } = fieldAt(game.types?.[rule.asset.component], rule.asset.path)
      if (rule.asset.entity || asset?.type !== 'asset' || !asset.immutable)
        throw new CompositionError(
          [...at, 'asset'],
          '대상의 고정 자원 참조가 필요합니다.',
          'relation.asset',
        )
    }
    for (const side of ['outgoing', 'incoming'] as const)
      if (type[side]) for (const { id } of game.entities) index.checkCount(type, side, id)
  }
  for (const list of outgoing.values()) list.sort((a, b) => order(a.to, b.to))
  for (const list of incoming.values()) list.sort((a, b) => order(a.from, b.from))
  for (const edge of edges) index.checkConstraints(edge)
  return index
}

function relationIndex(
  game: Game,
  scope: DataScope,
  links: Links,
  stored: Stored,
  tables: Indexes,
  /** A revised plan never edits a list that another plan can still read. */
  shared = false,
) {
  const { types, inverse, origin, outgoing, incoming, unique, owners, names } = tables
  function add(table: Table<string, Edge[]>, endpoint: End, edge: Edge) {
    const key = edgeKey(edge[endpoint], edge.relation)
    const list = table.get(key)
    if (!list) table.set(key, [edge])
    else if (!shared) list.push(edge)
    else {
      const far = endpoint === 'from' ? 'to' : 'from'
      let at = list.length
      while (at > 0 && order(list[at - 1][far], edge[far]) > 0) at--
      table.set(key, list.toSpliced(at, 0, edge))
    }
  }
  function withdraw(table: Table<string, Edge[]>, endpoint: End, edge: Edge) {
    const key = edgeKey(edge[endpoint], edge.relation)
    const rest = table.get(key)!.filter((item) => item !== edge)
    if (rest.length) table.set(key, rest)
    else table.delete(key)
  }
  function keysOf(type: RelationType, { relation, from, to }: Edge, fields: Edge['fields'] = {}) {
    return [['source', 'target'], ...(type.unique ?? [])].map((keys, j) => {
      const parts = keys.map((key) => (key === 'source' ? from : key === 'target' ? to : fields[key]))
      return { keys, parts, key: JSON.stringify([relation, j, ...parts]) }
    })
  }
  function checkEnds(edge: Edge) {
    const type = types.get(edge.relation)
    if (!type) return
    for (const end of ['from', 'to'] as const) {
      if (!checkEnd(scope, edge[end], type[end]))
        throw new CompositionError(
          [...edge.path, end === 'from' ? 'id' : 'to'],
          '관계 끝점이 요구한 구성을 충족하지 않습니다.',
          'relation.endpoint',
          'compile',
          { entity: edge[end], relation: edge.relation, end, requires: type[end] },
        )
    }
  }
  /** Check one edge and add it to every index. */
  function connect(edge: Edge) {
    const { relation, from, to, path } = edge
    const type = types.get(relation)
    if (inverse.has(relation))
      throw new CompositionError(
        [...path, 'id'],
        '역방향은 원본 연결에서 조회하세요.',
        'relation.inverse',
      )
    if (type) {
      checkEnds(edge)
      const fields = checkedRecord(scope, type.fields ?? {}, edge.fields ?? {}, [...path, 'fields'])
      if (Object.keys(fields).length) edge.fields = fields
      if (type.owned) {
        if (owners.get(to)?.length)
          throw new CompositionError(path, '중복 소유입니다.', 'relation.owned')
        owners.set(to, [from])
        if (!owners.has(from)) owners.set(from, [])
      }
      for (const { keys, parts, key } of keysOf(type, edge, fields)) {
        if (parts.some((v) => v === undefined || typeof v === 'object'))
          throw new CompositionError(path, '관계 키는 필수 단일 값이어야 합니다.', 'relation.key')
        const previous = unique.get(key)
        if (previous)
          throw new CompositionError(path, '중복 관계 키 ' + relation, 'relation.unique', 'compile', {
            previous,
            keys,
          })
        unique.set(key, path)
      }
    } else if (edge.fields)
      throw new CompositionError(
        [...path, 'fields'],
        '관계 필드에 대한 정의가 없습니다.',
        'relation.type',
      )
    if (!type || type.outgoing?.max === 1) {
      const key = edgeKey(from, relation)
      if (links.has(key))
        throw new CompositionError(
          [...path, 'id'],
          '중복 관계 ' + key,
          type ? 'relation.cardinality' : 'composition.invalid',
        )
      links.set(key, to)
    }
    names.add(relation)
    add(outgoing, 'from', edge)
    add(incoming, 'to', edge)
  }
  function disconnect(edge: Edge) {
    const { relation, from, to } = edge
    const type = types.get(relation)
    if (!type || type.outgoing?.max === 1) links.delete(edgeKey(from, relation))
    if (type?.owned) owners.delete(to)
    if (type) for (const { key } of keysOf(type, edge, edge.fields)) unique.delete(key)
    withdraw(outgoing, 'from', edge)
    withdraw(incoming, 'to', edge)
  }
  function filterTerms(type: RelationType, where: Count['where'], at: SourcePath, code: string) {
    return Object.entries(where ?? {}).map(([name, value]) => {
      const path = [...at, name]
      if (!type.fields || !Object.hasOwn(type.fields, name))
        throw new CompositionError(path, '관계 필드가 없습니다. ' + name, code)
      return [name, checkedData(scope, type.fields[name], value, path)] as const
    })
  }
  function checkCount(type: RelationType, side: 'outgoing' | 'incoming', id: string) {
    const limits = type[side]
    if (!limits) return
    const rows = (side === 'outgoing' ? outgoing : incoming).get(edgeKey(id, type.id))
    const actual = rows?.length ?? 0
    if (
      (actual > (limits.max ?? Infinity) || actual < (limits.min ?? 0)) &&
      checkEnd(scope, id, side === 'outgoing' ? type.from : type.to)
    )
      throw new CompositionError(
        rows?.at(-1)?.path ?? [...origin.get(type.id)!, side],
        '연결 수가 허용 범위를 벗어났습니다.',
        'relation.cardinality',
        'compile',
        { entity: id, relation: type.id, side, actual, ...limits },
      )
  }
  function checkConstraints(edge: Edge) {
    const { from, relation, to, path } = edge
    const type = types.get(relation)
    for (const [j, rule] of (type?.constraints ?? []).entries()) {
      const at = [...origin.get(relation)!, 'constraints', j]
      function violation(): never {
        throw new CompositionError(path, '연결 제약을 위반했습니다.', 'relation.constraint', 'compile', {
          from,
          relation,
          to,
          constraint: at,
        })
      }
      if (rule.kind === 'requires') {
        if (!outgoing.get(edgeKey(from, rule.relation))?.some((r) => r.to === to)) violation()
        continue
      }
      const field = stored.get(to + '.' + columnOf(rule.asset))
      if (
        rule.asset.entity ||
        field?.type.type !== 'asset' ||
        !field.type.immutable ||
        typeof field.value !== 'string'
      )
        throw new CompositionError(
          [...at, 'asset'],
          '대상의 고정 자원 참조가 필요합니다.',
          'relation.asset',
        )
      const row = scope.catalog!.collection(field.type.collection).get(field.value)
      if (!Object.hasOwn(row, rule.property))
        throw new CompositionError([...at, 'property'], '자원 속성이 없습니다.', 'relation.asset')
      const value = row[rule.property]
      if (rule.kind === 'allows') {
        if (!Array.isArray(value) || !value.includes(edge.fields?.[rule.key])) violation()
      } else if (sameData(value, rule.equals)) {
        const siblings = outgoing.get(edgeKey(from, relation))!
        if (
          siblings.some(
            (other) =>
              other !== edge &&
              Object.entries(rule.where).every(([key, v]) => sameData(v, other.fields?.[key])),
          )
        )
          violation()
      }
    }
  }
  function adjacent(entity: string, role: string, reverse = false): readonly Edge[] {
    const via = inverse.get(role)
    return (reverse !== !!via ? incoming : outgoing).get(edgeKey(entity, via ?? role)) ?? []
  }
  const destination = (role: string, edge: Edge) => (inverse.has(role) ? edge.from : edge.to)
  function has(entity: string, role: string, target: string) {
    return adjacent(entity, role).some((edge) => destination(role, edge) === target)
  }
  function traverse(entity: string, role: string) {
    if (!scope.entities.has(entity) || (!types.has(role) && !inverse.has(role)))
      throw new CompositionError([], '알 수 없는 시작점 또는 관계입니다.', 'query.reference', 'runtime')
    const visited = new Set([entity])
    for (const id of visited) for (const e of adjacent(id, role)) visited.add(destination(role, e))
    return [...visited].sort(order)
  }
  function filter(node: Count, path: SourcePath) {
    const type = types.get(inverse.get(node.relation) ?? node.relation)
    if ((node.entity && !scope.entities.has(node.entity)) || !type)
      throw new CompositionError(
        [...path, !type ? 'relation' : 'entity'],
        '관계 집계 대상이 없습니다.',
        'query.reference',
      )
    return filterTerms(type, node.where, [...path, 'where'], 'query.field')
  }
  function aggregate(node: Count, owner: string, path: SourcePath) {
    const entity = node.entity ?? owner
    const terms = filter(node, path)
    return adjacent(entity, node.relation).filter((edge) =>
      terms.every(([key, value]) => sameData(value, edge.fields?.[key])),
    ).length
  }
  /** Every edge that ends at an entity, whatever its relation is called. */
  function touching(entity: string, end: End) {
    const table = end === 'from' ? outgoing : incoming
    return [...names].flatMap((name) => table.get(edgeKey(entity, name)) ?? [])
  }
  return {
    game,
    adjacent,
    has,
    traverse,
    types,
    inverse,
    aggregate,
    filter,
    tables,
    connect,
    filterTerms,
    checkCount,
    checkConstraints,
    touching,
    /** Replace edges and repeat only the checks their endpoints can break.
     * `changed` rows were created or got another set of components. */
    revise(removed: readonly Edge[], added: readonly Edge[], changed: ReadonlySet<string>) {
      const ends = new Set(changed)
      for (const edge of removed) {
        disconnect(edge)
        ends.add(edge.from).add(edge.to)
      }
      for (const edge of added) {
        connect(edge)
        ends.add(edge.from).add(edge.to)
      }
      for (const { from, to, path, relation } of added) {
        if (!types.get(relation)?.owned) continue
        const seen = new Set<string>()
        for (let id: string | undefined = from; id !== undefined; id = owners.get(id)?.[0]) {
          if (id === to || seen.has(id))
            throw new CompositionError(path, '순환 소유입니다.', 'relation.cycle')
          seen.add(id)
        }
      }
      const constrained = new Set<Edge>()
      for (const id of ends) {
        if (!scope.entities.has(id)) continue
        for (const type of types.values()) {
          checkCount(type, 'outgoing', id)
          checkCount(type, 'incoming', id)
          if (type.constraints)
            for (const edge of outgoing.get(edgeKey(id, type.id)) ?? []) constrained.add(edge)
        }
      }
      for (const id of changed) {
        for (const edge of touching(id, 'from')) checkEnds(edge)
        for (const edge of touching(id, 'to')) {
          checkEnds(edge)
          constrained.add(edge)
        }
      }
      for (const edge of constrained) checkConstraints(edge)
    },
  }
}
export type Relationships = ReturnType<typeof relationIndex>
/** The same relations above other tables, for a plan that will be edited. */
export function forkRelations(
  { game, tables }: Relationships,
  scope: DataScope,
  links: Links,
  stored: Stored,
  journal: Journal,
) {
  return relationIndex(
    game,
    scope,
    links,
    stored,
    {
      ...tables,
      outgoing: new Overlay(tables.outgoing, journal),
      incoming: new Overlay(tables.incoming, journal),
      unique: new Overlay(tables.unique, journal),
      owners: new Overlay(tables.owners, journal),
      names: new Set(tables.names),
    },
    true,
  )
}

/** Compute the deletion closure before removing edges. A restrict edge
 * blocks only a survivor that would be left dangling. */
export function removeEntities(
  members: Map<string, Entity>,
  types: Map<string, RelationType>,
  first: string,
  path: SourcePath,
) {
  const removed = new Set([first])
  const edges = [...members.values()].flatMap(({ id, relations }) =>
    (relations ?? []).map((link) => ({
      from: id,
      to: link.to,
      type: types.get(link.id),
    })),
  )
  for (const id of removed)
    for (const { from, to, type } of edges) {
      if (from === id && type?.onSourceDelete === 'cascade') removed.add(to)
      if (to === id && type?.onTargetDelete === 'cascade') removed.add(from)
    }
  for (const { from, to, type } of edges) {
    if (!type || removed.has(from) === removed.has(to)) continue
    const policy = removed.has(from) ? type.onSourceDelete : type.onTargetDelete
    if ((policy ?? 'restrict') === 'restrict')
      throw new CompositionError(path, '참조 중인 개체입니다.', 'relation.restrict', 'compile', {
        from,
        to,
        relation: type.id,
      })
  }
  for (const id of removed) members.delete(id)
  for (const [id, member] of members) {
    if (!member.relations) continue
    const relations = member.relations.filter((link) => !removed.has(link.to) || !types.has(link.id))
    if (relations.length !== member.relations.length) members.set(id, { ...member, relations })
  }
  return removed
}
