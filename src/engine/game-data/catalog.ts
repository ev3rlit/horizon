import { checkTree, freeze } from '../declarations.js'
import type { z } from 'zod'
import { bundleSchema, querySchema, type Bundle, type KeyPart, type Query, type Row } from './schema.js'

type Collection = Bundle['collections'][string]
type Index = Collection['indexes'][number]
const none: readonly Row[] = Object.freeze([])

function field(source: unknown, path: string[], nullable = false): unknown {
  let value = source
  for (const part of path) {
    if (value === null && nullable) return null
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part))
      throw Error('Missing catalog path: ' + path.join('.'))
    value = (value as Row)[part]
  }
  return value
}

function tuple(parts: readonly unknown[], width: number) {
  if (
    parts.length !== width ||
    parts.some((p) => typeof p !== 'string' && typeof p !== 'boolean' && !Number.isFinite(p))
  )
    throw Error('Expected ' + width + ' scalar catalog key parts')
  return JSON.stringify(parts)
}

function buildIndex(records: readonly Row[], spec: Index, primary = false) {
  const { name, fields, unique, each } = spec
  if (each && (fields.length !== 1 || unique)) throw Error('Invalid list index: ' + name)
  const map = new Map<string, Row[]>()
  const paths = fields.map((f) => f.split('.'))
  function add(row: Row, parts: unknown[]) {
    if (!primary && parts.includes(null)) return
    const key = tuple(parts, fields.length)
    const found = map.get(key)
    if (!found) map.set(key, [row])
    else if (unique) throw Error('Duplicate ' + name + ' key: ' + key)
    else if (found.at(-1) !== row) found.push(row)
  }
  for (const row of records) {
    const parts = paths.map((path) => field(row, path, true))
    if (!each) add(row, parts)
    else if (parts[0] !== null) {
      if (!Array.isArray(parts[0])) throw Error('Expected list for index: ' + name)
      for (const item of parts[0]) add(row, [item])
    }
  }
  for (const group of map.values()) Object.freeze(group)
  return (parts: readonly KeyPart[]): readonly Row[] => map.get(tuple(parts, fields.length)) ?? none
}

function table(name: string, spec: Collection, lookup: (pos: number) => Row) {
  const records = Object.freeze(spec.rows.map(lookup))
  const primary = buildIndex(records, { name, fields: spec.key, unique: true }, true)
  const indexes = new Map<string, ReturnType<typeof buildIndex>>()
  for (const index of spec.indexes) {
    if (indexes.has(index.name)) throw Error('Duplicate index: ' + index.name)
    indexes.set(index.name, buildIndex(records, index))
  }
  return Object.freeze({
    count: records.length,
    all: () => records,
    get(...key: KeyPart[]) {
      const row = primary(key)[0]
      if (!row) throw Error('Missing ' + name + ' key: ' + JSON.stringify(key))
      return row
    },
    tryGet: (...key: KeyPart[]): Row | undefined => primary(key)[0],
    find(index: string, ...key: KeyPart[]) {
      const match = indexes.get(index)
      if (!match) throw Error('Unknown index: ' + name + '.' + index)
      return match(key)
    },
    [Symbol.iterator]: () => records[Symbol.iterator](),
  })
}

export type DataTable = ReturnType<typeof table>

/** Validate a Go transfer, detach it from the editor, then resolve indexes and
 * links once. Rows shared by scopes and both directions of a relation keep identity. */
export function openCatalogs(source: unknown, expectedVersion?: number) {
  // Bound each recursive row independently, including cyclic host values.
  // A large table can still hold more values than a single game declaration.
  if (source && typeof source === 'object') {
    if ('collections' in source && source.collections && Object.hasOwn(source.collections, '__proto__'))
      throw new TypeError('컬렉션에서 __proto__ 키를 사용할 수 없습니다.')
    if ('rows' in source && Array.isArray(source.rows)) for (const row of source.rows) checkTree(row)
  }
  const doc = bundleSchema.parse(source)
  if (expectedVersion !== undefined && expectedVersion !== doc.schemaVersion)
    throw Error('Expected game data schema version ' + expectedVersion)
  freeze(doc)
  function lookup(pos: number): Row {
    const row = doc.rows[pos]
    if (!row) throw Error('Invalid row number: ' + pos)
    return row
  }
  const tables = new Map<string, DataTable>()
  const members = new Map<string, Set<number>>()
  const used = new Set<number>()
  for (const [name, spec] of Object.entries(doc.collections)) {
    tables.set(name, table(name, spec, lookup))
    members.set(name, new Set(spec.rows))
    for (const id of spec.rows) used.add(id)
  }
  if (used.size !== doc.rows.length) throw Error('Unreachable catalog row')
  const links = new WeakMap<object, Map<string, readonly Row[]>>()
  for (const { from, path, property, kind, target, to } of doc.links) {
    const owner = field(lookup(from), path ?? [])
    if (!owner || typeof owner !== 'object' || Array.isArray(owner))
      throw Error('Invalid relation owner: ' + property)
    const group = links.get(owner) ?? new Map<string, readonly Row[]>()
    if (group.has(property)) throw Error('Duplicate relation: ' + property)
    const ids = members.get(target)
    if (
      !ids ||
      (kind === 'ManyToOne' && to.length > 1) ||
      new Set(to).size !== to.length ||
      to.some((pos) => !ids.has(pos))
    )
      throw Error('Invalid relation target: ' + property + ' → ' + target)
    group.set(property, Object.freeze(to.map(lookup)))
    links.set(owner, group)
  }
  function collection(name: string) {
    const found = tables.get(name)
    if (!found) throw Error('Unknown collection: ' + name)
    return found
  }
  function related(owner: object, property: string) {
    const linked = links.get(owner)?.get(property)
    if (!linked) throw Error('Unknown relation: ' + property)
    return linked
  }
  function query(input: Query): readonly Row[] {
    const { select, follow } = querySchema.parse(input)
    const data = collection(select.collection)
    let result: readonly Row[]
    switch (select.kind) {
      case 'all':
        result = data.all()
        break
      case 'key': {
        const match = data.tryGet(...select.key)
        result = match ? Object.freeze([match]) : none
        break
      }
      case 'index':
        result = data.find(select.index, ...select.key)
        break
    }
    // Stable distinct union at every hop keeps cyclic paths bounded by row count.
    for (const property of follow) {
      const next = new Set<Row>()
      for (const row of result) for (const linked of related(row, property)) next.add(linked)
      result = Object.freeze([...next])
    }
    return result
  }
  function one(input: Query): Row {
    const result = query(input)
    if (result.length !== 1)
      throw Error('Expected one ' + input.select.collection + ' result, found ' + result.length)
    return result[0]
  }
  return Object.freeze({
    schemaVersion: doc.schemaVersion,
    collections: Object.freeze([...tables.keys()]),
    collection,
    related,
    query,
    one,
    /** Bind selected data directly to a schema or defineFeature declaration. */
    expand<T>(input: Query, schema: z.ZodType<T>) {
      return Object.freeze(query(input).map((row) => schema.parse(row)))
    },
  })
}
export type Catalogs = ReturnType<typeof openCatalogs>
