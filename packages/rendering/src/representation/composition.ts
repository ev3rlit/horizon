import { observation } from '../engine'
import { same } from '../ir/data'
import { fail } from '../ir/fault'
import type { Supply } from './contract'

/** A replacement covers source IDs, independent of page IDs and backend draw counts. */
export type Portion<T> = Readonly<{
  id: string
  parts: readonly number[]
  value: T
}>
export type Replacement<T> = Readonly<{
  remove: readonly string[]
  add: readonly Portion<T>[]
  ready: boolean
  boundaries: boolean
  materials: boolean
}>
function check<T>(parent: readonly number[], parts: readonly Portion<T>[]) {
  if (
    parts.some((p) => !p.id) ||
    new Set(parts.map((p) => p.id)).size !== parts.length ||
    !observation.coverage(
      parent,
      parts.map((p) => p.parts),
    ).ok
  )
    fail(
      'representationOwnership',
      [],
      'Replacement must preserve the original disjoint source partition.',
    )
}

/** Apply child-first rewrites atomically, allowing a later replacement to span multiple parents.
 * A delayed child never causes a hole. Ambiguous or overlapping removals are authoring errors.
 */
export function replace<T>(
  source: readonly number[],
  roots: readonly Portion<T>[],
  steps: readonly Replacement<T>[],
) {
  check(source, roots)
  const declared = new Map(roots.map((r) => [r.id, r])),
    active = new Map(declared)
  const removed = new Set<string>()
  const deferred: string[] = []
  for (const step of steps) {
    const owners = step.remove.flatMap((id) => {
      const owner = declared.get(id)
      if (!owner || removed.has(id))
        fail('representationOwnership', [id], 'Unknown or already replaced parent.')
      removed.add(id)
      return owner.parts
    })
    check(owners, step.add)
    for (const part of step.add) {
      if (declared.has(part.id)) fail('representationOwnership', [part.id], 'Output ID reused.')
      declared.set(part.id, part)
    }
    if (!step.ready || !step.boundaries || !step.materials || step.remove.some((k) => !active.has(k))) {
      deferred.push(...step.add.map((p) => p.id))
      continue
    }
    for (const key of step.remove) active.delete(key)
    for (const part of step.add) active.set(part.id, part)
  }
  const result = [...active.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  check(source, result)
  return { parts: result, deferred }
}

/** Merge channel writers. A material filter may not silently replace the source depth or ID. */
export function augment(base: Supply, extra: Supply, write: readonly string[]): Supply {
  if (
    !write.length ||
    new Set(write).size !== write.length ||
    write.some((key) => base.provides.includes(key) || !extra.provides.includes(key))
  )
    fail('representationWriter', ['write'], 'Expected disjoint writers and measured channels.')
  const conditions = { ...base.conditions, ...extra.conditions }
  for (const [k, v] of Object.entries(base.conditions ?? {}))
    if (conditions[k] !== v) fail('representationConditions', [k], 'Mismatched domains.')
  const bounds = { ...base.bounds, ...extra.bounds }
  for (const [k, v] of Object.entries(base.bounds ?? {}))
    if (!same(bounds[k], v)) fail('representationConditions', [k], 'Conflicting error guarantees.')
  return observation.supplySchema.parse({
    provides: [...base.provides, ...write],
    conditions,
    bounds,
    lost: (base.lost ?? []).filter((k) => !write.includes(k)),
  })
}
