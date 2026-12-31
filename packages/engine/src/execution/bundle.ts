import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { ok, err, issue, type Result } from '../result.js'
import { id } from '../identifier.js'

const counter = z.int().nonnegative()
const boundarySchema = z.strictObject({
  plan: z.string().min(1),
  scope: id,
  revision: counter,
  timeUs: counter,
  cursor: counter,
  seed: counter,
})
const memberSchema = z.strictObject({
  id,
  format: z.string().min(1),
  length: counter,
  checksum: z.string(),
  data: z.string(),
})
export const bundleSchema = z.strictObject({
  version: z.literal(1),
  boundary: boundarySchema,
  members: z.array(memberSchema).min(1),
  checksum: z.string(),
})
export type Boundary = z.infer<typeof boundarySchema>
export type Bundle = z.infer<typeof bundleSchema>
export type Contributor = {
  id: string
  format: string
  read: () => { revision: number; value: unknown }
}
export type Receiver = {
  id: string
  format: string
  prepare: (value: unknown, boundary: Readonly<Boundary>) => { value: unknown; discard?(): void }
}
export type Candidate = { install(): Readonly<Record<string, unknown>>; discard(): void }

// Portable corruption check only. Parse the participant payload with its own schema before use.
function checksum(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16)
}
const invalid = (reason: string, member = '') =>
  err(issue('execution.bundle.' + reason, { kind: 'rejection', path: member ? [member] : [] }))
/** Capture participant data only at a common, committed revision. */
export function capture(boundary: Boundary, participants: readonly Contributor[]): Result<Bundle> {
  let member = ''
  try {
    const header = boundarySchema.parse(boundary)
    const seen = new Set<string>()
    const members = []
    for (const p of participants) {
      member = p.id
      if (seen.has(p.id)) return invalid('duplicate', member)
      seen.add(p.id)
      const { revision, value } = p.read()
      if (revision !== header.revision) return invalid('revision', member)
      checkTree(value)
      // Reconstructing a record can change field insertion order. Keep list order observable.
      const data = JSON.stringify(z.json().parse(value), (_key, item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item
        return Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      })
      members.push({ id: p.id, format: p.format, length: data.length, checksum: checksum(data), data })
    }
    const doc = { version: 1 as const, boundary: header, members }
    return ok(freeze(bundleSchema.parse({ ...doc, checksum: checksum(JSON.stringify(doc)) })))
  } catch {
    return invalid('capture', member)
  }
}
/** Prepare isolated values. Only the returned owner may be activated, exactly once. */
export function restore(
  input: unknown,
  bindings: { plan: string; scope: string; participants: readonly Receiver[] },
): Result<Candidate> {
  const release: (() => void)[] = []
  let pending = true
  function discard() {
    if (!pending) return
    pending = false
    for (const close of release.reverse()) {
      try {
        close()
      } catch {
        /* Dispose remaining unpublished candidates. */
      }
    }
  }
  let member = ''
  try {
    checkTree(input)
    const { checksum: expected, ...doc } = bundleSchema.parse(input)
    const { boundary, members } = doc
    if (expected !== checksum(JSON.stringify(doc))) return invalid('checksum')
    if (boundary.plan !== bindings.plan || boundary.scope !== bindings.scope) return invalid('plan')
    const lookup = new Map(bindings.participants.map((p) => [p.id, p]))
    if (lookup.size !== bindings.participants.length || members.length !== lookup.size)
      return invalid('members')
    for (const m of members) {
      if (
        lookup.get(m.id)?.format !== m.format ||
        m.length !== m.data.length ||
        m.checksum !== checksum(m.data)
      )
        return invalid('member', m.id)
      lookup.delete(m.id)
    }
    const staged: Record<string, unknown> = Object.create(null)
    for (const p of bindings.participants) {
      member = p.id
      const m = members.find((m) => m.id === member)!
      const part = p.prepare(JSON.parse(m.data), freeze(boundary))
      if (part.discard) release.push(() => part.discard!())
      staged[member] = part.value
    }
    return ok({
      install() {
        if (!pending) throw new Error('execution.bundle.closed')
        pending = false
        return Object.freeze(staged)
      },
      discard,
    })
  } catch {
    discard()
    return invalid('restore', member)
  }
}
