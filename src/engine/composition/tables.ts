import type { SourcePath } from '../result.js'

export type Table<K, V> = Pick<Map<K, V>, 'get' | 'has' | 'set' | 'delete'>
export type Members<K> = Pick<Set<K>, 'has'>
export type MemberTable<K> = Pick<Set<K>, 'has' | 'add' | 'delete'>

/** Every edit of a revised plan is written here first. A failed edit runs the
 * log backwards, so no caller needs its own copy of the plan. */
export class Journal {
  private readonly log: (() => void)[] = []
  add(undo: () => void) {
    this.log.push(undo)
  }
  commit() {
    this.log.length = 0
  }
  rollback() {
    for (let undo = this.log.pop(); undo; undo = this.log.pop()) undo()
  }
}

type Log = Journal | undefined
/** In-place edits of plain collections. A full link passes no journal. */
export function assign<K, V>(table: Map<K, V>, key: K, value: V, journal: Log) {
  if (journal) {
    const before = table.get(key)
    journal.add(() => (before === undefined ? table.delete(key) : table.set(key, before)))
  }
  table.set(key, value)
}
export function discard<K, V>(table: Map<K, V>, key: K, journal: Log) {
  const before = table.get(key)
  if (before === undefined) return
  table.delete(key)
  journal?.add(() => table.set(key, before))
}
export function include<K>(set: Set<K>, key: K, journal: Log) {
  if (set.has(key)) return
  set.add(key)
  journal?.add(() => set.delete(key))
}
export function exclude<K>(set: Set<K>, key: K, journal: Log) {
  if (set.delete(key)) journal?.add(() => set.add(key))
}
export function insert<T>(list: T[], index: number, item: T, journal: Log) {
  if (index === list.length) list.push(item)
  else list.splice(index, 0, item)
  journal?.add(() => list.splice(index, 1))
}
export function cut<T>(list: T[], index: number, count: number, journal: Log) {
  const removed = list.splice(index, count)
  journal?.add(() => list.splice(index, 0, ...removed))
}

const gone = Symbol('gone')
/** Reads fall through to a shared, unchanged table. Writes stay in this copy
 * and are recorded, so an edit costs only what it touches. */
export class Overlay<K, V> implements Table<K, V> {
  private readonly own = new Map<K, V | typeof gone>()
  constructor(
    private readonly base: Pick<Map<K, V>, 'get' | 'has'>,
    private readonly journal: Journal,
  ) {}
  get(key: K): V | undefined {
    const value = this.own.get(key)
    if (value !== undefined) return value === gone ? undefined : value
    return this.base.get(key)
  }
  has(key: K) {
    const value = this.own.get(key)
    return value === undefined ? this.base.has(key) : value !== gone
  }
  private write(key: K, value: V | typeof gone | undefined) {
    const before = this.own.get(key)
    if (value === undefined) this.own.delete(key)
    else this.own.set(key, value)
    this.journal.add(() => {
      if (before === undefined) this.own.delete(key)
      else this.own.set(key, before)
    })
  }
  set(key: K, value: V): Map<K, V> {
    this.write(key, value)
    // Chaining is never used here. The Map signature keeps both tables interchangeable.
    return this as unknown as Map<K, V>
  }
  delete(key: K) {
    if (!this.has(key)) return false
    this.write(key, this.base.has(key) ? gone : undefined)
    return true
  }
}
export class OverlaySet<K> implements MemberTable<K> {
  private readonly table: Overlay<K, true>
  constructor(base: Members<K>, journal: Journal) {
    this.table = new Overlay(
      { has: (key) => base.has(key), get: (key) => base.has(key) || undefined },
      journal,
    )
  }
  has(key: K) {
    return this.table.has(key)
  }
  add(key: K): Set<K> {
    if (!this.table.has(key)) this.table.set(key, true)
    return this as unknown as Set<K>
  }
  delete(key: K) {
    return this.table.delete(key)
  }
}

/** First index whose key is not below the wanted one, in an ascending list. */
export function lowerBound<T>(list: readonly T[], key: (item: T) => number, wanted: number) {
  // New rows almost always belong at the end.
  if (!list.length || key(list[list.length - 1]) < wanted) return list.length
  let low = 0,
    high = list.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (key(list[middle]) < wanted) low = middle + 1
    else high = middle
  }
  return low
}

/** Compiled sources name an entity by the serial number of its row. Removing
 * an earlier entity moves the document index, but never the compiled plan. */
const rowToken = '@row'
export const rowPath = (serial: number): SourcePath => [rowToken, serial]
export const inRow = (path: SourcePath) => path[0] === rowToken
/** Replace row serials by document indices anywhere in a detached value.
 * Untouched parts are shared, and translating twice changes nothing. */
export function locate<T>(value: T, indexOf: (serial: number) => number): T {
  function visit(node: unknown): unknown {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) {
      if (node[0] === rowToken && typeof node[1] === 'number')
        return ['entities', indexOf(node[1]), ...node.slice(2)]
      let copy: unknown[] | undefined
      for (const [i, item] of node.entries()) {
        const next = visit(item)
        if (next !== item) (copy ??= node.slice())[i] = next
      }
      return copy ?? node
    }
    const prototype = Object.getPrototypeOf(node)
    if (prototype !== Object.prototype && prototype !== null) return node
    let copy: Record<string, unknown> | undefined
    for (const [key, item] of Object.entries(node)) {
      const next = visit(item)
      if (next !== item) (copy ??= { ...node })[key] = next
    }
    return copy ?? node
  }
  return visit(value) as T
}
