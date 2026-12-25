import { z } from 'zod'
import { fail, freeze, reject } from './contracts.js'
import { selectTargets, type TargetBody } from './targeting.js'
import type { AbilityRuntime, AbilitySystem, Vector3, HitData } from './runtime.js'

// A numeric coordinate is fixed. A string reads the current attribute, in
// the same world units as the closed ball used by selectTargets.
const axis = z.union([z.number().min(-1e12).max(1e12), z.string().min(1)])
export const bodySchema = z.strictObject({
  center: z.tuple([axis, axis, axis]),
  radius: z.number().positive().max(1e12),
  side: z.string().min(1),
  alive: z.string().min(1).optional(),
})
export type BodyBinding = Readonly<
  Omit<z.infer<typeof bodySchema>, 'center'> & {
    center: readonly [number | string, number | string, number | string]
  }
>

export const areaSchema = z.strictObject({
  radius: z.number().nonnegative().max(1e12),
  relation: z.enum(['ally', 'enemy', 'any']),
  limit: z.int().positive().optional(),
})
export type AreaQuery = Readonly<z.infer<typeof areaSchema>>
export type AreaSelection = Readonly<{
  origin: Vector3
  hits: readonly HitData[]
  targets: readonly number[]
}>

function position(actor: AbilitySystem, body: BodyBinding): Vector3 {
  const axis = (a: number | string) => {
    const value = typeof a === 'string' ? actor.read(a) : a
    if (Math.abs(value) > 1e12) fail('InvalidCoordinate', String(a))
    return value
  }
  return [axis(body.center[0]), axis(body.center[1]), axis(body.center[2])]
}

/** One membership snapshot per application. Never keep an actor reference
 * or a preview hit in a suspended cast. Sides are relative to the caster. */
export function queryArea(
  runtime: AbilityRuntime,
  bodies: ReadonlyMap<number, BodyBinding>,
  caster: AbilitySystem,
  center: AbilitySystem,
  query: AreaQuery,
): AreaSelection {
  const parsed = areaSchema.safeParse(query)
  if (!parsed.success) fail('InvalidArea', parsed.error.issues[0].path.join('.'))
  if (runtime.resolveSystem(caster.id) !== caster) reject('InvalidSource')
  if (runtime.resolveSystem(center.id) !== center) reject('InvalidTarget')
  const origin = position(center, bodies.get(center.id) ?? reject('MissingBody'))
  const side = bodies.get(caster.id)?.side ?? reject('MissingBody')
  const candidates: TargetBody[] = []
  for (const [id, body] of bodies) {
    const actor = runtime.resolveSystem(id)
    if (!actor || (body.alive && actor.read(body.alive) <= 0)) continue
    candidates.push({ actor, center: position(actor, body), radius: body.radius, side: body.side })
  }
  const hits = selectTargets(runtime, candidates, { ...parsed.data, origin, side }).map(
    (item) => item.hit,
  )
  return freeze({ origin, hits, targets: hits.map((hit) => hit.targetId) })
}
