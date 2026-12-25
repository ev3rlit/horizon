import { z } from 'zod'
import type { AbilityRuntime, AbilitySystem, Vector3 } from '../abilities/runtime.js'
import { abilitySchema, checked, identifier, type Ability, type Immutable } from './model.js'

const range = z.number().nonnegative().max(1e12)
const chainOptions = z.strictObject({
  reach: range,
  jump: range,
  hitsByLevel: z.array(z.int().min(1).max(512)).min(1).max(512),
  alive: identifier.optional(),
  amplify: z.strictObject({ tag: identifier, multiplier: z.number().positive() }).optional(),
})
type Options = Immutable<z.infer<typeof chainOptions>>
export type Chain = Options & Readonly<{ version: 1; kind: 'chain'; hit: Ability }>
export const chainSchema: z.ZodType<Chain> = chainOptions.extend({
  version: z.literal(1),
  kind: z.literal('chain'),
  hit: abilitySchema,
})
export const readChain = (input: unknown) => checked(chainSchema, input)
export const chain = (hit: Ability, options: Options) =>
  readChain({ ...checked(chainOptions, options), version: 1, kind: 'chain', hit })

export type ChainTarget = { readonly actor: AbilitySystem; readonly center: Vector3 }

function position(point: Vector3): Vector3 {
  if (
    point.length !== 3 ||
    !Number.isFinite(point[0]) ||
    !Number.isFinite(point[1]) ||
    !Number.isFinite(point[2])
  )
    throw new RangeError('Invalid chain position')
  return point
}

/** A synchronous spatial query over the host's candidate formation. One
 * yield = one normal cast. Resume after resolving it, so knockback, death
 * and status changes are visible at the next jump. Ties retain input order.
 * No target references or iterators are part of the saved declaration. */
export function* chainHits<T extends ChainTarget>(
  recipe: Chain,
  runtime: AbilityRuntime,
  level: number,
  origin: Vector3,
  candidates: readonly T[],
) {
  const count = recipe.hitsByLevel[level - 1]
  if (!Number.isSafeInteger(level) || !count) throw new RangeError('Invalid chain level')
  let from = position(origin)
  const visited = new Set<number>()
  while (visited.size < count) {
    let nearest: T | undefined,
      contact: Vector3 = from
    let limit = visited.size ? recipe.jump : recipe.reach
    for (const candidate of candidates) {
      const { actor } = candidate
      if (visited.has(actor.id) || runtime.resolveSystem(actor.id) !== actor || actor.status !== 'Alive')
        continue
      if (recipe.alive && actor.read(recipe.alive) <= 0) continue
      const point = position(candidate.center)
      const [x, y, z] = point
      const distance = Math.hypot(x - from[0], y - from[1], z - from[2])
      if (distance > limit || (nearest && distance === limit)) continue
      nearest = candidate
      contact = point
      limit = distance
    }
    if (!nearest) return
    visited.add(nearest.actor.id)
    const bonus = recipe.amplify
    const multiplier = bonus && nearest.actor.readTagCount(bonus.tag) > 0 ? bonus.multiplier : 1
    const to = [...contact] as const
    yield { from: [...from] as const, to, target: nearest, multiplier }
    if (visited.size === count) return
    // A defeated body can leave the formation immediately. In that case
    // its last contact point is the only remaining origin.
    from = runtime.resolveSystem(nearest.actor.id) === nearest.actor ? position(nearest.center) : to
  }
}
