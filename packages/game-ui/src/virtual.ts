/** @module Stable item identity and bounded DOM windows for fixed-height lists. */
import type { UIItem } from './frame.js'

export type ListRow = { key: string; generation?: number | string }

/** Keep selection and draft state by item identity across filtering and offscreen recycling. */
export function listWindow<T extends ListRow, D = unknown>() {
  let byKey = new Map<string, T>()
  let selected: string | undefined
  const drafts = new Map<string, D>()
  function update(rows: readonly T[]) {
    const next = new Map<string, T>()
    for (const row of rows) {
      if (!row.key || next.has(row.key)) throw Error('ui.duplicateKey')
      next.set(row.key, row)
    }
    for (const [key, old] of byKey) {
      if (!next.has(key) || next.get(key)?.generation !== old.generation) {
        drafts.delete(key)
        if (selected === key) selected = undefined
      }
    }
    byKey = next
  }
  function window(
    keys: readonly string[],
    size: { width: number; height: number; rowHeight: number; scrollTop: number; overscan?: number },
    project: (
      row: T,
      selected: boolean,
      draft?: D,
    ) => Omit<UIItem, 'key' | 'generation' | 'y' | 'height'>,
  ) {
    const { width, height, rowHeight, scrollTop, overscan = 1 } = size
    if (
      ![width, height, rowHeight].every((n) => Number.isFinite(n) && n > 0) ||
      !Number.isFinite(scrollTop) ||
      !Number.isSafeInteger(overscan) ||
      overscan < 0
    )
      throw RangeError('ui.window')
    if (new Set(keys).size !== keys.length) throw Error('ui.duplicateKey')
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
    const end = Math.min(keys.length, Math.ceil((scrollTop + height) / rowHeight) + overscan)
    const items: UIItem[] = []
    for (let i = start; i < end; i++) {
      const key = keys[i]
      const row = byKey.get(key)
      if (!row) throw Error('ui.reference')
      items.push({
        ...project(row, key === selected, drafts.get(key)),
        key,
        generation: row.generation,
        y: i * rowHeight,
        height: rowHeight,
      })
    }
    return { width, height: Math.max(height, keys.length * rowHeight), items }
  }
  return {
    update,
    window,
    select(key?: string) {
      if (key !== undefined && !byKey.has(key)) return false
      selected = key
      return true
    },
    edit(key: string, value: D) {
      if (!byKey.has(key)) return false
      drafts.set(key, value)
      return true
    },
    get selected() {
      return selected
    },
    clear() {
      byKey.clear()
      drafts.clear()
      selected = undefined
    },
  }
}
