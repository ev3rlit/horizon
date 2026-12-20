import { z } from 'zod'
import type { SourceDocument } from './input.js'
import { mapSources } from './locations.js'

// Both animation keys and driver stops allow a standalone member or a
// nonempty list. Parse that shape directly so errors keep the input index.
export function orderedParts<T extends z.ZodType>(item: T) {
  const list = z.array(item).nonempty()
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
) {
  return mapSources(base.diagnose, ([name, index, ...rest]) => {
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
