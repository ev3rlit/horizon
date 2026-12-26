// Experimental, deliberately absent from the public operation entry point.
// The coordinator owns both sources. Unrelated ChangeSources cannot promise
// a common revision, so sessions still reject independent changing inputs.
import {
  createSource,
  deliverAll,
  rowId,
  rowsOf,
  type RowData,
  type RowEdit,
  type RowId,
} from '../composition/change-set.js'

type Connection = {
  left: readonly RowData[]
  right: readonly RowData[]
  foreignKey: string
  /** Joined column name -> column to copy from the referenced row. */
  columns: Readonly<Record<string, string>>
}
type Edits = { left?: readonly RowEdit[]; right?: readonly RowEdit[] }

export function linkedTables({ left, right, foreignKey, columns }: Connection) {
  const names = Object.entries(columns)
  if (
    !names.length ||
    names.some(([name]) => name === 'id' || name === '__proto__' || name === foreignKey)
  )
    throw Error('Invalid linked columns')
  const foreign = (row: RowData) => rowId(row[foreignKey])
  const dependents = new Map<RowId, Set<RowId>>()
  function add(row: RowData) {
    const key = foreign(row)
    let ids = dependents.get(key)
    if (!ids) dependents.set(key, (ids = new Set()))
    ids.add(rowId(row.id))
  }
  function remove(row: RowData) {
    const key = foreign(row)
    const ids = dependents.get(key)!
    ids.delete(rowId(row.id))
    if (!ids.size) dependents.delete(key)
  }
  function project(row: RowData, target: RowData | undefined): RowData {
    if (!target) throw Error('Missing reference ' + String(foreign(row)))
    const result = { ...row }
    for (const [name, key] of names) {
      if (Object.hasOwn(row, name)) throw Error('Duplicate linked column ' + name)
      if (!Object.hasOwn(target, key)) throw Error('Missing referenced column ' + key)
      result[name] = target[key]
    }
    return result
  }
  let revision = 0,
    busy = false,
    closed = false
  function allowDispose() {
    if (busy) throw Error('Reentrant linked disposal')
  }
  function close() {
    if (closed) return
    closed = true
    dependents.clear()
    deliverAll([a.source.dispose, b.source.dispose, output.source.dispose])
  }
  const a = createSource(left, 'id', close, allowDispose)
  const b = createSource(right, 'id', close, allowDispose)
  const output = createSource(
    rowsOf(a.source).map((row) => {
      add(row)
      return project(row, b.source.get(foreign(row)))
    }),
    'id',
    close,
    allowDispose,
  )

  function commit(edits: Edits, expected = revision) {
    if (closed) throw Error('Inactive linked tables')
    if (busy) throw Error('Reentrant linked commit')
    if (expected !== revision) throw Error('Stale linked revision')
    if (!Number.isSafeInteger(revision + 1)) throw Error('Linked revision exhausted')
    busy = true
    try {
      const rows = a.prepare(edits.left ?? [])
      const refs = b.prepare(edits.right ?? [])
      if (closed) throw Error('Inactive linked tables')
      if (!rows.changes.length && !refs.changes.length) return revision
      const targets = new Map(refs.changes.map((c) => [c.id, c.after?.row]))
      const touched = new Map(rows.changes.map((c) => [c.id, c]))
      const affected = new Set(touched.keys())
      for (const key of targets.keys()) {
        for (const id of dependents.get(key) ?? []) affected.add(id)
      }
      // Iterate new rows in the source's final insertion order. Patches to
      // existing keys keep their rank; remove + insert must acquire a new rank.
      const delta: RowEdit[] = []
      for (const id of affected) {
        const change = touched.get(id)
        const row = change ? change.after?.row : a.source.get(id)
        const replaced = change && change.before?.order !== change.after?.order
        if (replaced && change.before) delta.push({ remove: id })
        if (!row) continue
        const key = foreign(row)
        const joined = project(row, targets.has(key) ? targets.get(key) : b.source.get(key))
        delta.push(replaced ? { insert: joined } : { id, patch: joined })
      }
      const result = output.prepare(delta)
      if (closed) throw Error('Inactive linked tables')
      // No validation, subscriptions or user projections run during install.
      rows.install()
      refs.install()
      result.install()
      for (const { before, after } of rows.changes) {
        if (before) remove(before.row)
        if (after) add(after.row)
      }
      revision++
      deliverAll([rows.notify, refs.notify, result.notify])
      return revision
    } finally {
      busy = false
    }
  }
  return {
    left: a.source,
    right: b.source,
    joined: output.source,
    get revision() {
      return revision
    },
    commit,
    dispose() {
      allowDispose()
      close()
    },
  }
}
