import { snapshot } from '../cinematic/data.js'
import { fail, ok, type Result } from '../cinematic/result.js'
import { connectChanges, type ChangeSource } from '../composition/change-set.js'
import { Directory } from './directory.js'
import { sameData } from '../declarations.js'
import type { TiledField, FieldTile } from '../field/tiles.js'
import type { Observation, ObservationQuery } from './index.js'

type Stamp = Readonly<
  Pick<ObservationQuery, 'scope' | 'generation' | 'at' | 'revision'> & {
    originRevision?: number
  }
>
/** Owner's immutable projection handle. A serialized descriptor is not a handle. */
export type Projection = Required<Stamp> & Readonly<{ count: number }>
export type Revision = Stamp &
  Readonly<{
    previous?: Projection
    write?: Readonly<Record<string, unknown>>
    remove?: readonly string[]
  }>
export type Changes = Readonly<{
  /** Full enumerates all extant keys. A delta also enumerates deleted keys. */
  full: boolean
  keys: readonly string[]
}>

type Entry = Readonly<{
  stamp: Required<Stamp>
  descriptor: object
  rows?: boolean
  token: object
  parent?: object
  changed: readonly string[]
}> &
  (
    | Readonly<{ tiles: TiledField; pages: Directory<FieldTile> }>
    | Readonly<{ tiles?: undefined; pages: Directory }>
  )
// The key is a capability issued by an owner, never an externally supplied
// "immutable" flag. A parent token has no link back to its pages or ancestors.
const issued = new WeakMap<object, Entry>()
const pinned = new WeakMap<Observation, ReadonlyMap<string, Entry>>()

export function registerTiles(
  tiles: TiledField,
  pages: Directory<FieldTile>,
  changed: readonly string[],
  parent?: object,
) {
  const { scope, revision, at, originRevision } = tiles.spec
  const token = Object.freeze({})
  issued.set(tiles, {
    stamp: { scope: scope.id, generation: scope.generation, at, revision, originRevision },
    get descriptor() {
      return tiles.reference
    },
    pages,
    changed,
    parent,
    token,
    tiles,
  })
  return token
}

export function projection(value: unknown) {
  return issued.get(value as object)
}
export function attach(read: Observation, entries: ReadonlyMap<string, Entry>) {
  if (entries.size) pinned.set(read, entries)
}
export function detach(read: Observation) {
  pinned.delete(read)
}
export function resolveRevision(read: Observation, field: string) {
  const entry = pinned.get(read)?.get(field)
  return entry && read.valid() ? entry : undefined
}

// A built-in sampler may consume a revision token instead of serializing the
// projection. A user adapter must still receive only the public descriptor.
const readers = new WeakMap<object, { read: Observation; field: string }>()
export function registerReader(sample: object, read: Observation, field: string) {
  readers.set(sample, { read, field })
}
export function readerInput(read: Observation, field: string, sample?: object) {
  const owner = sample && readers.get(sample)
  if (owner?.read === read && owner.field === field) return resolveRevision(read, field)?.token
  return read.values[field]
}

function publish(
  stamp: Required<Stamp>,
  { pages, changed }: ReturnType<Directory['commit']>,
  parent?: object,
  rows = false,
) {
  const descriptor = Object.freeze({ ...stamp, count: pages.size })
  const handle = Object.freeze({ ...descriptor })
  issued.set(handle, {
    stamp,
    descriptor,
    pages,
    token: Object.freeze({}),
    parent,
    rows,
    changed,
  })
  return handle
}

/** Follow committed rows on their revision clock. Each key is JSON.stringify(row ID)
 * so numeric IDs remain distinct from strings. A page contains the row and its order. */
export function rows(
  source: ChangeSource,
  scope: string,
  generation: number,
): Result<
  Readonly<{
    current(): Result<Projection>
    release(): void
  }>
> {
  if (typeof scope !== 'string' || !scope.trim() || !Number.isSafeInteger(generation) || generation < 0)
    return fail('schema')
  let current: Projection | undefined
  try {
    const connection = connectChanges(
      source,
      {
        prepare({ revision, changes }) {
          const base = current && issued.get(current)
          const delta = new Map<string, unknown>()
          for (const { id, after } of changes) delta.set(JSON.stringify(id), after)
          const directory: Directory = base?.pages ?? new Directory()
          const batch = directory.commit(delta)
          const next = publish(
            { scope, generation, revision, at: revision, originRevision: 0 },
            batch,
            base?.token,
            true,
          )
          return {
            install() {
              current = next
            },
            notify() {},
          }
        },
        close() {
          current = undefined
        },
      },
      { rowsOnly: true },
    )
    const unsubscribe = connection.release
    return ok(
      Object.freeze({
        current: () => (current ? ok(current) : fail('authority')),
        release() {
          unsubscribe()
          current = undefined
        },
      }),
    )
  } catch {
    return fail('authority')
  }
}

/** Publish one atomic revision. Detach untrusted writes exactly once, before sharing. */
export function revise(input: Revision): Result<Projection> {
  try {
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))
    )
      return fail('schema')
    for (const key of Reflect.ownKeys(input)) {
      const d = Object.getOwnPropertyDescriptor(input, key)
      if (
        typeof key !== 'string' ||
        !d?.enumerable ||
        !('value' in d) ||
        ![
          'scope',
          'generation',
          'revision',
          'at',
          'originRevision',
          'previous',
          'write',
          'remove',
        ].includes(key)
      )
        return fail('schema')
    }
    const { scope, generation, revision, at, originRevision = 0, previous } = input
    if (
      typeof scope !== 'string' ||
      !scope.trim() ||
      ![generation, revision, at, originRevision].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return fail('schema')
    const prior = previous === undefined ? undefined : issued.get(previous)
    if (previous !== undefined && (!prior || prior.tiles || prior.rows)) return fail('authority')
    if (prior) {
      const s = prior.stamp
      if (scope !== s.scope || generation !== s.generation) return fail('generation')
      if (revision !== s.revision + 1 || at < s.at || originRevision < s.originRevision)
        return fail('range')
    }
    const write = snapshot(input.write === undefined ? {} : input.write)
    const remove = snapshot(input.remove === undefined ? [] : input.remove)
    if (!write || typeof write !== 'object' || Array.isArray(write) || !Array.isArray(remove))
      return fail('schema')
    const base = prior?.pages ?? new Directory()
    const delta = new Map<string, unknown>()
    for (const key of remove) {
      if (
        typeof key !== 'string' ||
        !key ||
        Object.hasOwn(write, key) ||
        !base.has(key) ||
        delta.has(key)
      )
        return fail('range')
      delta.set(key, undefined)
    }
    for (const [key, value] of Object.entries(write)) {
      if (!key) return fail('schema')
      if (base.has(key) && sameData(value, base.get(key))) continue
      delta.set(key, value)
    }
    const stamp = { scope, generation, at, revision, originRevision }
    return ok(publish(stamp, base.commit(delta), prior?.token))
  } catch {
    return fail('schema')
  }
}

/** Read one immutable page without reconstructing other pages or replaying a log. */
export function page(read: Observation, field: string, key: string): Result<unknown> {
  const entry = resolveRevision(read, field)
  if (!entry) return fail('authority', [field])
  if (typeof key !== 'string' || !key) return fail('schema')
  if (!entry.pages.has(key)) return fail('missing', [field, key])
  return ok(entry.pages.get(key))
}

/** Compare authenticated projections. Missing history requires the current full projection. */
export function changes(
  previous: Observation | undefined,
  read: Observation,
  field: string,
): Result<Changes> {
  const entry = resolveRevision(read, field)
  if (!entry) return fail('authority', [field])
  const before = previous && resolveRevision(previous, field)
  if (previous && !before) return fail('authority', [field])
  if (
    previous &&
    before &&
    previous.source === read.source &&
    previous.producerClock === read.producerClock &&
    previous.frameOfReference === read.frameOfReference &&
    previous.originRevision === read.originRevision &&
    (entry.parent === before.token || entry.token === before.token)
  ) {
    return ok(
      Object.freeze({
        full: false,
        keys: entry.token === before.token ? Object.freeze([]) : entry.changed,
      }),
    )
  }
  return ok(Object.freeze({ full: true, keys: Object.freeze([...entry.pages.keys()].sort()) }))
}
