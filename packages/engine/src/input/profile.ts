import { z } from 'zod'
import { id } from '../identifier.js'
import type { Result } from '../result.js'
import { compile, failure, type Document, type Plan, type Mapping } from './plan.js'
import type { Catalog } from '../device/index.js'
import { freeze, sameData } from '../declarations.js'

const address = z.string().regex(/^[A-Za-z][\w-]{0,63}\.[A-Za-z][\w-]{0,63}$/)
const settings = z.strictObject({
  channel: z.string().optional(),
  scale: z.number().nonnegative().optional(),
  deadZone: z.number().min(0).lt(1).optional(),
  invert: z.boolean().optional(),
  toggle: z.boolean().optional(),
  power: z.number().positive().optional(),
})
export const profileSchema = z.strictObject({
  version: z.literal(1),
  base: z.int().positive(),
  player: id.optional(),
  overrides: z.record(address, settings),
})
export type Profile = z.infer<typeof profileSchema>
export type Patch = { context: string; id: string; before?: Mapping; after?: Mapping }
/** Compose explicit, ordered layers. Unresolved IDs are returned for the profile editor. */
export function profile(
  document: Document,
  options: {
    base: number
    player: string
    project?: Profile
    device?: Profile
    user?: Profile
    aliases?: Record<string, string>
    catalog?: Catalog
  },
): Result<{ plan: Plan; orphans: string[]; user: Profile }> {
  const copy = structuredClone(document)
  const original = new Map(
    copy.contexts.flatMap((c) => c.mappings.map((m) => [c.id + '.' + m.id, m] as const)),
  )
  const orphans: string[] = []
  const user: Profile = { version: 1, base: options.base, player: options.player, overrides: {} }
  for (const [index, layer] of [options.project, options.device, options.user].entries()) {
    if (!layer) continue
    const read = profileSchema.safeParse(layer)
    if (!read.success || read.data.base > options.base) return failure('profile')
    if (layer.player && layer.player !== options.player) return failure('scope')
    const touched = new Set<string>()
    for (const [name, override] of Object.entries(read.data.overrides)) {
      const key = layer.base === options.base ? name : (options.aliases?.[name] ?? name)
      if (touched.has(key)) return failure('conflict', ['overrides', name])
      touched.add(key)
      const mapping = original.get(key)
      if (!mapping) {
        orphans.push(name)
        if (index === 2) user.overrides[name] = override
        continue
      }
      const { channel, toggle, ...transform } = override
      if (channel) mapping.from = channel
      if (toggle === true) mapping.trigger = { op: 'toggle' }
      if (toggle === false)
        mapping.trigger = document.contexts
          .find((c) => c.id === key.split('.')[0])!
          .mappings.find((m) => m.id === mapping.id)!.trigger ?? { op: 'pressed' }
      if (Object.keys(transform).length) mapping.transform = { ...mapping.transform, ...transform }
      if (index === 2) user.overrides[key] = override
    }
  }
  const result = compile(copy, options.catalog)
  return result.ok ? { ok: true, value: freeze({ plan: result.value, orphans, user }) } : result
}

/** Compute detached edits. A compare-and-swap against the session revision publishes them. */
export function patch(document: Document, changes: readonly Patch[]): Result<Document> {
  const copy = structuredClone(document),
    touched = new Set<string>()
  for (const [i, change] of changes.entries()) {
    const context = copy.contexts.find((c) => c.id === change.context)
    const key = change.context + '.' + change.id
    if (!context || touched.has(key) || (change.after && change.after.id !== change.id))
      return failure('conflict', ['changes', i])
    touched.add(key)
    const index = context.mappings.findIndex((m) => m.id === change.id)
    if (change.before && !sameData(change.before, context.mappings[index]))
      return failure('stale', ['changes', i, 'before'])
    if (!change.after) {
      if (index < 0) return failure('reference', ['changes', i])
      context.mappings.splice(index, 1)
    } else if (index < 0) context.mappings.push(structuredClone(change.after))
    else context.mappings[index] = structuredClone(change.after)
  }
  return { ok: true, value: freeze(copy) }
}
