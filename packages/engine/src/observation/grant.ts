export type Span = readonly [number, number]
export type GrantSpec = Readonly<{
  id: string
  scope: string
  generation: number
  fields: readonly string[]
  span: Span
}>
export type Grant = GrantSpec & { valid(): boolean; revoke(): void }
const grants = new WeakSet<object>()
const tick = (n: number) => Number.isSafeInteger(n) && n >= 0

/** Issue a revocable read capability from a trusted owner's public projection. */
export function authorize(spec: GrantSpec): Grant {
  const span = Object.freeze([...spec.span] as [number, number])
  const fields = Object.freeze([...new Set(spec.fields)])
  let live =
    !!spec.id &&
    !!spec.scope &&
    tick(spec.generation) &&
    tick(span[0]) &&
    tick(span[1]) &&
    span[1] > span[0]
  const grant = Object.freeze({
    id: spec.id,
    scope: spec.scope,
    generation: spec.generation,
    fields,
    span,
    valid: () => live,
    revoke: () => {
      live = false
    },
  })
  grants.add(grant)
  return grant
}

/** Reject structurally similar, unissued grants before opening a protected read. */
export function authorized(grant: Grant) {
  return grants.has(grant) && grant.valid()
}
