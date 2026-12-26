import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  fields,
  inputs,
  list,
  logic,
  lookup,
  math,
} from '../operation/index.js'
import { attempt, type Result } from '../result.js'
import { checked, fail } from './source.js'
import type { ElementKey } from './solid.js'

const key: z.ZodType<ElementKey> = z.lazy(() => z.array(z.union([z.string(), key])).nonempty())
const site = z.strictObject({
  key,
  i: z.int(),
  j: z.int(),
  x: z.number(),
  z: z.number(),
  priority: z.int(),
  excluded: z.enum(['outside', 'forbidden']).optional(),
})
export type ModelSite = Readonly<z.infer<typeof site>>
export type SiteRegion = Readonly<{
  id: string
  cut: string
  candidates: readonly ModelSite[]
}>
export type SiteDecision = Readonly<{
  region: string
  site: ModelSite
  reason: 'selected' | 'outside' | 'forbidden' | 'spacing' | 'budget'
  blockedBy?: ElementKey
  distance?: number
}>

const schema = {
  rows: z.array(
    z.object({
      id: z.string(),
      i: z.int(),
      j: z.int(),
      x: z.number(),
      z: z.number(),
      priority: z.int(),
      eligible: z.boolean(),
    }),
  ),
  spacing2: z.number(),
  budget: z.int(),
}
function selection() {
  const { rows, spacing2, budget } = inputs(schema)
  const order = c.sortBy(rows, c.desc('priority'), c.asc('i'), c.asc('j'), c.asc('id'))
  const groups = c.partition(order, (r) => lookup(r, 'eligible'))
  const kept = c.reduce(lookup(groups, 'passed'), c.limit(rows, 0), (winners, item) => {
    const clear = c.every(winners, (other) => {
      const dx = math.subtract(lookup(item, 'x'), lookup(other, 'x'))
      const dz = math.subtract(lookup(item, 'z'), lookup(other, 'z'))
      return compare.atLeast(math.add(math.multiply(dx, dx), math.multiply(dz, dz)), spacing2)
    })
    return logic.choose(
      clear,
      c.flatMap(list(winners, list(item)), (chunk) => chunk),
      winners,
    )
  })
  return checked(compile(fields({ order, kept, selected: c.limit(kept, budget) }), { inputs: schema }))
}
let plan: ReturnType<typeof selection> | undefined

/** Resolve a complete set of regions from one input cut. Spacing in local XZ metres
 * is enforced against earlier winners before applying the display budget. */
export function resolveModelSites(
  regions: readonly SiteRegion[],
  rules: Readonly<{
    regions: readonly string[]
    cut: string
    spacing: number
    budget: number
  }>,
): Result<readonly SiteDecision[]> {
  return attempt(() => {
    checkTree(regions)
    checkTree(rules)
    const remaining = new Set(rules.regions)
    if (!rules.cut || !remaining.size || remaining.size !== rules.regions.length)
      fail('regions', ['regions'])
    if (!Number.isSafeInteger(rules.budget) || rules.budget < 0) fail('budget', ['budget'])
    const spacing2 = rules.spacing ** 2
    if (!Number.isFinite(spacing2) || rules.spacing < 0) fail('spacing', ['spacing'])
    const byId = new Map<string, { site: ModelSite; region: string }>()
    for (const [i, region] of regions.entries()) {
      if (region.cut !== rules.cut) fail('inputCut', ['regions', i, 'cut'])
      if (!region.id || !remaining.delete(region.id)) fail('regions', ['regions', i, 'id'])
      for (const [j, input] of region.candidates.entries()) {
        const parsed = site.parse(input)
        const id = JSON.stringify(parsed.key)
        if (byId.has(id)) fail('duplicateKey', ['regions', i, 'candidates', j, 'key'], { id })
        byId.set(id, { site: parsed, region: region.id })
      }
    }
    if (remaining.size) fail('incomplete', ['regions'], { missing: [...remaining] })
    const rows = [...byId].map(
      ([
        id,
        {
          site: { i, j, x, z, priority, excluded },
        },
      ]) => ({ id, i, j, x, z, priority, eligible: !excluded }),
    )
    const { order, kept, selected } = checked(
      execute((plan ??= selection()), { inputs: { rows, spacing2, budget: rules.budget } }),
    )
    const rank = new Map(kept.map((item, i) => [item.id, i]))
    const winners: typeof rows = []
    return freeze(
      order.map(({ id, x, z }): SiteDecision => {
        const source = byId.get(id)!
        if (source.site.excluded) return { ...source, reason: source.site.excluded }
        const index = rank.get(id)
        if (index !== undefined) {
          winners.push(kept[index])
          return { ...source, reason: index < selected.length ? 'selected' : 'budget' }
        }
        const blocker = winners.find((other) => (x - other.x) ** 2 + (z - other.z) ** 2 < spacing2)
        if (!blocker) return fail('spacing', ['candidates', id])
        return {
          ...source,
          reason: 'spacing',
          blockedBy: byId.get(blocker.id)!.site.key,
          distance: Math.hypot(x - blocker.x, z - blocker.z),
        }
      }),
    )
  })
}
