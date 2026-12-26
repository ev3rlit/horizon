import { checkTree, freeze, sameData } from '../declarations.js'
import { receivers, releaseOnce } from '../subscription.js'

export type RowId = string | number
export type RowData = Readonly<Record<string, unknown>>
export type RowEdit = { insert: RowData } | { id: RowId; patch: RowData } | { remove: RowId }
export type VersionedRow = Readonly<{ row: RowData; order: number }>
export type RowChange = Readonly<{
  id: RowId
  before?: VersionedRow
  after?: VersionedRow
  fields: readonly string[]
}>
export type ChangeSet = Readonly<{ revision: number; changes: readonly RowChange[] }>

// Every participant prepares against the same revision. Installation only
// swaps prepared state. Delivery happens after all installed views are current.
type Prepared = { install(): void; notify(): void }
type Participant = { prepare(set: ChangeSet): Prepared; close(): void }
export interface ChangeSource {
  readonly revision: number
  readonly size: number
  readonly key: string
  get(id: RowId): RowData | undefined
  subscribe(listener: (set: ChangeSet) => void): () => void
  dispose(): void
}
export type ConnectionEvent = 'connect' | 'initial-list' | 'initial-fields'
type Observe = (event: ConnectionEvent) => void
// This handoff belongs to one synchronous open. Do not store it on the
// source, the plan, a session or its release callback.
export type InitialReplay = Readonly<{ source: ChangeSource; batch: ChangeSet }>
const noFields: readonly string[] = Object.freeze([])
type Connection = { observe?: Observe; replay?: InitialReplay; rowsOnly?: boolean }
type Binding = (
  participant: Participant,
  options: Connection,
) => {
  initial: InitialReplay
  release: () => void
}
const bindings = new WeakMap<ChangeSource, Binding>()
export function connectChanges(
  source: ChangeSource,
  participant: Participant,
  options: Connection = {},
) {
  const bind = bindings.get(source)
  if (!bind) throw Error('Inactive change source')
  return bind(participant, options)
}
/** Every current row of a source in table order. A participant that is still
 * preparing a batch passes it to see the rows as they would be after it. */
export function rowsOf(source: ChangeSource, batch?: ChangeSet): readonly RowData[] {
  const rows = new Map<RowId, VersionedRow>()
  const apply = ({ changes }: ChangeSet) => {
    for (const { id, before, after } of changes) {
      if (!after || before?.order !== after.order) rows.delete(id)
      if (after) rows.set(id, after)
    }
  }
  const prepare = (set: ChangeSet) => {
    apply(set)
    return { install() {}, notify() {} }
  }
  connectChanges(source, { prepare, close() {} }).release()
  if (batch && batch.revision !== source.revision) apply(batch)
  return Array.from(rows.values(), (entry) => entry.row)
}
export function rowId(value: unknown): RowId {
  if (
    (typeof value === 'string' && value.length) ||
    (typeof value === 'number' && Number.isSafeInteger(value))
  )
    return value
  throw Error('Expected a stable string or integer row ID')
}
function object(value: unknown): asserts value is RowData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a row')
}
export function deliverAll(actions: (() => void)[]) {
  let failure: { error: unknown } | undefined
  for (const action of actions) {
    try {
      action()
    } catch (error) {
      failure ??= { error }
    }
  }
  if (failure) throw failure.error
}

export function createSource(
  initial: readonly RowData[],
  key: string,
  release?: () => void,
  beforeDispose?: () => void,
) {
  if (typeof key !== 'string' || !key || key === '__proto__') throw Error('Invalid ID column')
  if (!Array.isArray(initial)) throw Error('Expected an array of rows')
  const detach = releaseOnce(release)
  const entries = new Map<RowId, VersionedRow>()
  const participants = new Set<Participant>()
  const listeners = receivers<[ChangeSet]>()
  let order = 0,
    revision = 0,
    busy = false,
    closed = false
  function active() {
    if (closed) throw Error('Inactive change source')
  }
  function idle() {
    active()
    if (busy) throw Error('Reentrant change set')
  }
  function insert(row: unknown, rank: number): VersionedRow {
    object(row)
    if (!Object.hasOwn(row, key)) throw Error('Missing row ID ' + key)
    return freeze({ row: structuredClone(row), order: rank })
  }
  checkTree(initial, 4_000_000, 76)
  for (const row of initial) {
    const entry = insert(row, order++)
    const id = rowId(row[key])
    if (entries.has(id)) throw Error('Duplicate row ID ' + id)
    entries.set(id, entry)
  }
  const source: ChangeSource = {
    key,
    get revision() {
      return revision
    },
    get size() {
      return entries.size
    },
    get(id) {
      active()
      return entries.get(id)?.row
    },
    subscribe(listener) {
      active()
      return listeners.subscribe(listener)
    },
    dispose() {
      if (closed) return
      // An owner may be in the middle of publishing a coordinated update.
      beforeDispose?.()
      closed = true
      bindings.delete(source)
      for (const p of participants) p.close()
      participants.clear()
      entries.clear()
      listeners.clear()
      detach()
    },
  }
  function register(p: Participant) {
    participants.add(p)
    return () => participants.delete(p)
  }
  bindings.set(source, (p, { observe, replay, rowsOnly }) => {
    idle()
    observe?.('connect')
    let initial = replay
    if (!initial || initial.source !== source || initial.batch.revision !== revision) {
      observe?.('initial-list')
      let changes: RowChange[]
      if (rowsOnly) {
        // Only validation and the index consume this initial replay. Neither
        // consults the field list on insert. Never omit it on published edits.
        changes = new Array(entries.size)
        let next = 0
        entries.forEach((after, id) => {
          changes[next++] = { id, after, fields: noFields }
        })
      } else {
        observe?.('initial-fields')
        changes = Array.from(entries, ([id, after]) => ({ id, after, fields: Object.keys(after.row) }))
      }
      initial = { source, batch: { revision, changes } }
    }
    p.prepare(initial.batch).install()
    return { initial, release: register(p) }
  })
  function prepare(edits: readonly RowEdit[], expected = revision) {
    idle()
    if (expected !== revision) throw Error('Stale change set')
    checkTree(edits, 4_000_000, 76)
    if (!Array.isArray(edits)) throw Error('Expected row edits')
    let next = order
    const pending = new Map<RowId, VersionedRow | undefined>()
    const patched = new Map<RowId, Set<string>>()
    const find = (id: RowId) => (pending.has(id) ? pending.get(id) : entries.get(id))
    for (const edit of edits) {
      object(edit)
      if ('insert' in edit && Object.keys(edit).length === 1) {
        const after = insert(edit.insert, next++)
        const id = rowId(after.row[key])
        if (find(id)) throw Error('Duplicate row ID ' + id)
        pending.delete(id)
        pending.set(id, after)
      } else if ('remove' in edit && Object.keys(edit).length === 1) {
        const id = rowId(edit.remove)
        if (!find(id)) throw Error('Missing row ' + id)
        pending.set(id, undefined)
      } else if ('patch' in edit && 'id' in edit && Object.keys(edit).length === 2) {
        const id = rowId(edit.id),
          old = find(id)
        if (!old) throw Error('Missing row ' + id)
        object(edit.patch)
        if (Object.hasOwn(edit.patch, key) && edit.patch[key] !== id) throw Error('Immutable row ID')
        const fields = patched.get(id) ?? new Set<string>()
        for (const k of Object.keys(edit.patch)) fields.add(k)
        patched.set(id, fields)
        pending.set(
          id,
          freeze({ order: old.order, row: { ...old.row, ...structuredClone(edit.patch) } }),
        )
      } else throw Error('Invalid row edit')
    }
    const changes: RowChange[] = []
    for (const [id, after] of pending) {
      const before = entries.get(id)
      if (!before && !after) continue
      const names =
        before && after && before.order === after.order
          ? patched.get(id)!
          : new Set([...Object.keys(before?.row ?? {}), ...Object.keys(after?.row ?? {})])
      const fields = [...names].filter((k) => !sameData(before?.row[k], after?.row[k]))
      if (!fields.length && before?.order === after?.order) continue
      changes.push({ id, ...(before && { before }), ...(after && { after }), fields })
    }
    if (!changes.length) return { changes, install() {}, notify() {} }
    if (!Number.isSafeInteger(next) || !Number.isSafeInteger(revision + 1))
      throw Error('Change sequence exhausted')
    const batch = freeze({ revision: revision + 1, changes })
    const staged = Array.from(participants, (p) => p.prepare(batch))
    return {
      changes: batch.changes,
      install() {
        for (const { id, after, before } of changes) {
          if (!after || before?.order !== after.order) entries.delete(id)
          if (after) entries.set(id, after)
        }
        order = next
        revision = batch.revision
        for (const entry of staged) entry.install()
      },
      notify() {
        busy = true
        try {
          deliverAll([...staged.map((p) => p.notify), () => listeners.deliver(batch)])
        } finally {
          busy = false
        }
      },
    }
  }
  function commit(edits: readonly RowEdit[], expected = revision) {
    const batch = prepare(edits, expected)
    batch.install()
    batch.notify()
    return revision
  }
  return { source, prepare, commit }
}

/** Create a table of rows that is edited by commit and reports what changed. Data owned by the
 * caller is detached once. Only edits enter the hot path. */
export function track(initial: readonly RowData[], key = 'id') {
  const { source, commit } = createSource(initial, key)
  return Object.assign(source, { commit })
}
