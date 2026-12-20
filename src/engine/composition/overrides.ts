import { EngineFault, issue, type SourcePath } from '../result.js'

export type EditStep = Readonly<{
  kind: 'add' | 'replace' | 'remove'
  id: string
  source: SourcePath
  previous?: SourcePath
}>
type Edit<P, T> =
  | { kind: 'group'; parts: readonly P[] }
  | { kind: 'add'; item: T }
  | { kind: 'replace'; field: string; item: T }
  | { kind: 'remove'; id: string }

/** Inline nested parts in declaration order. A replacement keeps its slot,
 * while removing and adding the same name moves it to the end. Diagnostics
 * and inspection retain paths in the original document, including edits. */
export function expandParts<P, T extends { id: string }>(
  domain: string,
  parts: readonly P[],
  describe: (part: P) => Edit<P, T>,
) {
  const active = new Map<string, { item: T; source: SourcePath }>()
  const steps: EditStep[] = []
  function expand(parts: readonly P[], prefix: SourcePath) {
    for (const [i, part] of parts.entries()) {
      const source = [...prefix, 'parts', i]
      const edit = describe(part)
      if (edit.kind === 'group') {
        expand(edit.parts, source)
        continue
      }
      const id = edit.kind === 'remove' ? edit.id : edit.item.id
      const location = edit.kind === 'replace' ? [...source, edit.field] : source
      const previous = active.get(id)?.source
      if (edit.kind === 'add' ? !!previous : !previous)
        throw new EngineFault(
          issue(domain + (previous ? '.duplicate' : '.unknown'), {
            phase: 'compile',
            path: [...location, 'id'],
            context: previous ? { id, previous } : { id },
          }),
        )
      steps.push({ kind: edit.kind, id, source, ...(previous ? { previous } : {}) })
      if (edit.kind === 'remove') active.delete(id)
      else active.set(id, { item: edit.item, source: location })
    }
  }
  expand(parts, [])
  return { active, steps }
}
