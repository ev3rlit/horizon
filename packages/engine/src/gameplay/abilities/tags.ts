import { array, choice, fail, freeze, integer, keys, record } from './contracts.js'
import { letterNumberRanges } from './unicode15.js'
export type Tag = string
function letterNumber(cp: number): boolean {
  let lo = 0,
    hi = letterNumberRanges.length / 2 - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1,
      start = letterNumberRanges[mid * 2]!,
      end = letterNumberRanges[mid * 2 + 1]!
    if (cp < start) hi = mid - 1
    else if (cp > end) lo = mid + 1
    else return true
  }
  return false
}
export function tag(value: unknown): Tag {
  if (typeof value !== 'string' || value.length === 0) fail('InvalidTag')
  let segment = false
  for (const c of value) {
    if (c === '.') {
      if (!segment) fail('InvalidTag')
      segment = false
    } else {
      if (c !== '_' && !letterNumber(c.codePointAt(0)!)) fail('InvalidTag')
      segment = true
    }
  }
  if (!segment) fail('InvalidTag')
  return value
}
export function matches(owned: Tag, query: Tag) {
  return owned === query || owned.startsWith(query + '.')
}
export interface TagQuery {
  readonly op: 'All' | 'Any' | 'None'
  readonly tags: readonly Tag[]
  readonly queries: readonly TagQuery[]
}
/** Declare a tag condition such as `query({ op: 'Any', tags: ['State.Bound'] })`. A tag
 * also matches the tags below it. */
export function query(input: unknown = { op: 'All' }, depth = 0): TagQuery {
  if (depth > 64) fail('QueryDepthExceeded')
  const d = record(input)
  keys(d, ['op', 'tags', 'queries'])
  return freeze({
    op: choice(d.op, ['All', 'Any', 'None']),
    tags: array(d.tags ?? []).map(tag),
    queries: array(d.queries ?? []).map((q) => query(q, depth + 1)),
  })
}
export function visitQueryTags(q: TagQuery, visit: (value: Tag) => void): void {
  for (const name of q.tags) visit(name)
  for (const child of q.queries) visitQueryTags(child, visit)
}
export function evaluateQuery(q: TagQuery, has: (tag: Tag) => boolean): boolean {
  if (!q.tags.length && !q.queries.length) return q.op !== 'Any'
  const values = [...q.tags.map(has), ...q.queries.map((child) => evaluateQuery(child, has))]
  return q.op === 'All'
    ? values.every(Boolean)
    : q.op === 'Any'
      ? values.some(Boolean)
      : !values.some(Boolean)
}
/**
 * Registered tag names. Without a dictionary every syntactically valid tag is accepted.
 * Registering a tag also registers its parents.
 */
export class TagDictionary {
  readonly #known?: ReadonlySet<Tag>
  constructor(known?: Iterable<Tag>) {
    if (!known) return
    const result = new Set<Tag>()
    for (const value of known)
      for (let t = tag(value); !result.has(t);) {
        result.add(t)
        const dot = t.lastIndexOf('.')
        if (dot < 0) break
        t = t.slice(0, dot)
      }
    this.#known = result
  }
  get enabled(): boolean {
    return this.#known !== undefined
  }
  check(value: unknown, path?: string): Tag {
    const t = tag(value)
    if (this.#known && !this.#known.has(t)) fail('UnknownTag', path ?? t)
    return t
  }
  checkQuery(q: TagQuery, path?: string): void {
    if (!this.#known) return
    q.tags.forEach((t, i) => this.check(t, path && `${path}.tags[${i}]`))
    q.queries.forEach((child, i) => this.checkQuery(child, path && `${path}.queries[${i}]`))
  }
}
/** Value-owned counters; mutations are staged by AbilitySystem, not exposed to hosts. */
export function counts(grants: Iterable<readonly Tag[]>): Map<Tag, number> {
  const result = new Map<Tag, number>()
  for (const list of grants)
    for (const value of list) {
      let ancestor = value
      for (;;) {
        result.set(ancestor, integer((result.get(ancestor) ?? 0) + 1))
        const dot = ancestor.lastIndexOf('.')
        if (dot < 0) break
        ancestor = ancestor.slice(0, dot)
      }
    }
  return result
}
/** Extension IDs are namespaced identifiers; unlike owned tags they allow interior hyphens. */
export function extensionId(value: unknown): string {
  if (typeof value !== 'string' || value.split('.').some((s) => s.startsWith('-') || s.endsWith('-')))
    fail('InvalidExtensionId')
  tag(value.replaceAll('-', '_'))
  return value
}
