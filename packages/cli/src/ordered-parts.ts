import { z } from 'zod'
import type { SourceDocument } from './input.js'
import { mapSources } from './locations.js'

// A single append, replacement or removal has an unambiguous source.
export const editChoice = [
  { when: 'remove', then: { exclude: ['with', 'replace'] }, otherwise: { oneOf: ['with', 'replace'] } },
] as const

// Parse one member or its list directly so errors keep the input index.
// When available, reuse the engine's list schema, including its capacity.
export function orderedParts<T extends z.ZodType>(
  item: T,
  list: z.ZodArray<T> = z.array(item).nonempty(),
) {
  return {
    schema: z.union([item, list]),
    read(doc: SourceDocument) {
      return doc.interpret((value) => (Array.isArray(value) ? list.parse(value) : [item.parse(value)]))
    },
  }
}

// A create command takes members, whereas compose starts with a document
// that already owns the named list. Only the former needs its prefix removed.
export function orderedOrigins(
  field: string,
  base: SourceDocument,
  count: number,
  creating: boolean,
  extra?: SourceDocument,
  diagnose = base.diagnose,
) {
  return mapSources(diagnose, ([name, index, ...rest]) => {
    if (name !== field) return
    if (typeof index !== 'number')
      return { diagnose: (extra ?? base).diagnose, path: [], ancestor: true }
    const appended = index >= count
    if (!appended && !creating) return
    const doc = appended ? extra : base
    if (!doc) return
    return {
      diagnose: doc.diagnose,
      path: Array.isArray(doc.value) ? [appended ? index - count : index, ...rest] : rest,
    }
  })
}
