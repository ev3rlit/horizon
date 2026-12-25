import { id as identifier } from '../identifier.js'
import { EngineFault, issue, type SourcePath } from '../result.js'

export type EditStep = Readonly<{
  kind: 'add' | 'replace' | 'remove'
  id: string
  scope?: string
  source: SourcePath
  previous?: SourcePath
}>
type Form =
  | { kind: 'group' }
  | { kind: 'add' | 'remove'; scope?: string }
  | { kind: 'replace'; field: string; scope?: string }
export type PartForms = Readonly<Record<string, Form>>

/** Check every discriminator and each replacement field against the
 * domain's declaration union. The vocabulary itself is plain data. */
type FormFor<A, P, T> = A extends { parts: readonly P[] }
  ? { kind: 'group' }
  : A extends T
    ? { kind: 'add'; scope?: string }
    : A extends { id: string }
      ? { kind: 'remove'; scope?: string }
      : {
          kind: 'replace'
          scope?: string
          field: Extract<{ [K in keyof A]: A[K] extends T ? K : never }[keyof A], string>
        }
export type PartSyntax<P extends { kind: string }, T extends { id: string }> = {
  [K in P['kind']]: FormFor<Extract<P, { kind: K }>, P, T>
}
type PartEntry<T> = { item: T; id: string; scope?: string; source: SourcePath }
type Mode = { domain: string } | { prefix: SourcePath; token: SourcePath }
type Prior = { scope?: string }

function field(input: unknown, name: string): unknown {
  if (input && typeof input === 'object') return Object.getOwnPropertyDescriptor(input, name)?.value
}

/** A removal or replacement names the previous definition, so navigation
 * at that token stops before the edit. Other references see the final set.
 * In an incomplete draft, skip malformed instructions without invoking any
 * domain compiler. The strict caller has already checked the full schema. */
function expand<T extends { id: string }>(parts: unknown, forms: PartForms, mode: Mode) {
  const active = new Map<string, PartEntry<T>>()
  const steps: EditStep[] = []
  let prior: Prior | undefined
  function visit(items: unknown, prefix: SourcePath): void {
    if (!Array.isArray(items)) return
    for (const [i, part] of items.entries()) {
      if (prior) return
      const name = field(part, 'kind')
      if (typeof name !== 'string' || !Object.hasOwn(forms, name)) continue
      const edit = forms[name]
      const source = [...prefix, 'parts', i]
      if (edit.kind === 'group') {
        visit(field(part, 'parts'), source)
        continue
      }
      const item = edit.kind === 'replace' ? field(part, edit.field) : part
      const location = edit.kind === 'replace' ? [...source, edit.field] : source
      const scope: Record<string, string> = edit.scope === undefined ? {} : { scope: edit.scope }
      if (
        'token' in mode &&
        edit.kind !== 'add' &&
        mode.token.length === location.length + 1 &&
        mode.token.at(-1) === 'id' &&
        location.every((segment, index) => mode.token[index] === segment)
      ) {
        prior = scope
        return
      }
      const id = field(item, 'id')
      if (typeof id !== 'string' || ('token' in mode && !identifier.safeParse(id).success)) continue
      const key = edit.scope === undefined ? id : edit.scope + ':' + id
      const previous = active.get(key)?.source
      if (edit.kind === 'add' ? !!previous : !previous) {
        if ('token' in mode) continue
        throw new EngineFault(
          issue(mode.domain + (previous ? '.duplicate' : '.unknown'), {
            phase: 'compile',
            path: [...location, 'id'],
            context: previous ? { id, ...scope, previous } : { id, ...scope },
          }),
        )
      }
      if ('domain' in mode)
        steps.push({ kind: edit.kind, id, ...scope, source, ...(previous ? { previous } : {}) })
      if (edit.kind === 'remove') active.delete(key)
      else active.set(key, { id, ...scope, item: item as T, source: location })
    }
  }
  visit(parts, 'prefix' in mode ? mode.prefix : [])
  return { active, steps, prior }
}

export function expandParts<P extends { kind: string }, T extends { id: string }>(
  domain: string,
  parts: readonly P[],
  forms: PartSyntax<P, T> & PartForms,
) {
  const { active, steps } = expand<T>(parts, forms, { domain })
  return { active, steps }
}

export function draftParts(parts: unknown, forms: PartForms, prefix: SourcePath, token: SourcePath) {
  const { active, prior } = expand(parts, forms, { prefix, token })
  return { entries: [...active.values()], prior }
}
