import { z } from 'zod'
import { located, readOperand, type SourceDocument } from './input.js'
import type { Environment } from './protocol.js'
import { mapSources, overlaidSource } from './locations.js'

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

// Resolve dependencies on the completed list. A replacement owns only
// its nested member, while a CLI removal has no range in either file.
export function orderedEditor<T, R>(edit: {
  read: (doc: SourceDocument) => T[]
  compile: (name: string, prefix: T[], additions: T[]) => R
  field: string
  replace: (replacement: SourceDocument) => T
  remove: (name: string, scope?: string) => T
}) {
  async function create(env: Environment, name: string, withFile?: string, prefix: T[] = []) {
    if (!withFile) return edit.compile(name, prefix, [])
    const extra = await readOperand(env, withFile, 'with')
    const additions = edit.read(extra)
    const diagnose = orderedOrigins('parts', extra, prefix.length, false, extra)
    return located(diagnose, () => edit.compile(name, prefix, additions))
  }
  async function compose(
    files: Environment,
    args: { remove?: string; replace?: string; with?: string; scope?: string },
    doc: SourceDocument,
    base: { id: string; parts: T[] },
  ) {
    const count = base.parts.length
    const assemble = (changes: T[]) => edit.compile(base.id, base.parts, changes)
    if (args.remove) {
      const change = edit.remove(args.remove, args.scope)
      return located(
        (error) => (error.path[0] === 'parts' && error.path[1] === count ? [] : doc.diagnose(error)),
        () => assemble([change]),
      )
    }
    if (args.replace) {
      const extra = await readOperand(files, args.replace, 'replace')
      const change = edit.replace(extra)
      const diagnose = overlaidSource(doc.diagnose, ['parts', count, edit.field], extra.diagnose)
      return located(diagnose, () => assemble([change]))
    }
    const extra = await readOperand(files, args.with!, 'with')
    const additions = edit.read(extra)
    return located(orderedOrigins('parts', doc, count, false, extra), () => assemble(additions))
  }
  return { create, compose }
}

// The engine chooses how many entries a branch retains, including ties.
// Project any later indices back to the original append operand.
export function timelineEntries<T extends z.ZodType>(field: string, list: z.ZodArray<T>) {
  const entries = orderedParts(list.element, list)
  return {
    schema: entries.schema,
    async append<R>(
      env: Environment,
      doc: SourceDocument,
      count: number,
      withFile: string | undefined,
      assemble: (items: z.output<T>[]) => R,
      diagnose = doc.diagnose,
    ) {
      const extra = withFile ? await readOperand(env, withFile, 'with') : undefined
      const additions = extra ? entries.read(extra) : []
      return located(orderedOrigins(field, doc, count, false, extra, diagnose), () =>
        assemble(additions),
      )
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
