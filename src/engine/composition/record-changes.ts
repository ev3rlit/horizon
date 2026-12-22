import { createSource, deliverAll, rowId, type RowData, type RowEdit } from './change-set.js'

type Row = Record<string, unknown>
type Journal = ReturnType<typeof createSource> & {
  edits: RowEdit[]
  members: Set<unknown>
  rows: unknown[]
}

// A journal is local to one execution, never part of the serialized game.
// Only tables explicitly tracked by the caller pay for a membership index.
export function recordChanges(state: Row) {
  const tables = new Map<string, Journal>()
  const undo: (() => void)[] = []
  return {
    track(name: string, key: string) {
      const rows = state[name]
      if (!Object.hasOwn(state, name) || !Array.isArray(rows)) throw Error('Expected table ' + name)
      if (tables.has(name)) throw Error('Table already tracked ' + name)
      const table = {
        ...createSource(rows, key, () => tables.delete(name)),
        edits: [],
        rows,
        members: new Set(rows),
      }
      tables.set(name, table)
      return table.source
    },
    get(name: string) {
      return tables.get(name)
    },
    record(table: Journal, item: unknown, patch: Row | undefined, index?: number) {
      const row = item as RowData
      const key = table.source.key
      const id = rowId(row[key])
      const rows = table.rows
      if (patch) {
        if (Object.hasOwn(patch, key) && patch[key] !== id) throw Error('Immutable row ID')
        table.edits.push({ id, patch })
        const before = Object.keys(patch).map((k) => [k, Object.hasOwn(row, k), row[k]] as const)
        undo.push(() => {
          for (const [k, had, v] of before)
            if (had) (row as Row)[k] = v
            else delete (row as Row)[k]
        })
      } else if (index === undefined) {
        if (table.members.has(row)) throw Error('Duplicate row ID ' + id)
        table.edits.push({ insert: { ...row } })
        table.members.add(row)
        undo.push(() => {
          rows.pop()
          table.members.delete(row)
        })
      } else {
        table.edits.push({ remove: id })
        table.members.delete(row)
        undo.push(() => {
          rows.splice(index, 0, item)
          table.members.add(row)
        })
      }
    },
    flush() {
      if (!undo.length) return
      const prepared = []
      for (const t of tables.values()) if (t.edits.length) prepared.push(t.prepare(t.edits))
      for (const p of prepared) p.install()
      undo.length = 0
      for (const t of tables.values()) t.edits.length = 0
      deliverAll(prepared.map((p) => p.notify))
    },
    abort() {
      for (let i = undo.length - 1; i >= 0; i--) undo[i]()
      undo.length = 0
      for (const t of tables.values()) t.edits.length = 0
    },
    close() {
      for (const t of tables.values()) t.source.dispose()
    },
  }
}
export type RecordChanges = ReturnType<typeof recordChanges>
