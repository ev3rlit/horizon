import { sweepSphere } from '../../domains/physics.js'
import type { AbilitySystem, CastOptions } from './runtime.js'
import { type Handle, type Result, boundary, reject } from './contracts.js'

import { fail, finite, freeze, integer } from './contracts.js'
import { AbilityTask } from './tasks.js'
import type { AbilityRuntime, HitData, Vector3 } from './runtime.js'

export interface TargetData {
  readonly targets: readonly number[]
  readonly hits?: readonly HitData[]
  readonly origin?: Vector3
  readonly destination?: Vector3
}
export function copyTargets(input: TargetData): TargetData {
  const copy = structuredClone(input)
  if (!Array.isArray(copy.targets) || new Set(copy.targets).size !== copy.targets.length)
    fail('InvalidTargetList')
  for (const id of copy.targets) integer(id, 1)
  for (const hit of copy.hits ?? [])
    if (!copy.targets.includes(hit.targetId) || !hit.point) fail('InvalidHitTarget')
  for (const vector of [
    copy.origin,
    copy.destination,
    ...(copy.hits ?? []).flatMap((h) => [h.point, h.normal]),
  ]) {
    if (vector === undefined) continue
    if (!Array.isArray(vector) || vector.length !== 3) fail('InvalidVector')
    for (const n of vector) finite(n)
  }
  return freeze(copy)
}
export interface TargetSelectionHost {
  open(selection: {
    preview(data: TargetData): void
    confirm(data: TargetData): void
    cancel(): void
  }): () => void
}
export class TargetSelectionTask extends AbilityTask<TargetData> {
  #preview?: TargetData
  get preview() {
    return this.#preview
  }
  #session?: AbilityRuntime
  #host?: TargetSelectionHost
  constructor(session: AbilityRuntime, host: TargetSelectionHost) {
    super()
    this.#session = session
    this.#host = host
  }
  protected onStart() {
    this.cleanup(() => {
      this.#session = undefined
      this.#host = undefined
      this.#preview = undefined
    })
    const accept = (data: TargetData, confirm: boolean) => {
      if (this.state !== 'Running') return
      try {
        const selection = copyTargets(data)
        if (confirm && selection.targets.some((id) => !this.#session?.resolveSystem(id)))
          fail('StaleTarget')
        this.#preview = selection
        if (confirm) this.complete(selection)
      } catch (e) {
        this.failed(e)
      }
    }
    this.cleanup(
      this.#host!.open({
        preview: (d) => accept(d, false),
        confirm: (d) => accept(d, true),
        cancel: () => this.cancel(),
      }),
    )
  }
}

export interface TargetBody {
  readonly actor: AbilitySystem
  readonly center: Vector3
  readonly radius: number
  readonly side: string
  /** Larger numbers win before distance when order = 'priority'. */
  readonly priority?: number
}
export interface TargetQuery {
  readonly origin: Vector3
  /** Without a destination, test a closed ball. With one, sweep it. */
  readonly destination?: Vector3
  readonly radius: number
  readonly side: string
  readonly relation: 'ally' | 'enemy' | 'any'
  readonly order?: 'nearest' | 'priority' | 'contact'
  readonly limit?: number
  readonly alive?: string
}
/** Pure query over a single branch. Keep actor references in the preview
 * only; combat reports and snapshots contain stable target IDs and hit data. */
export function selectTargets<T extends TargetBody>(
  runtime: AbilityRuntime,
  bodies: readonly T[],
  query: TargetQuery,
) {
  const count = query.limit === undefined ? bodies.length : integer(query.limit, 1)
  const seen = new Set<number>()
  const hits = []
  for (const body of bodies) {
    const { actor, side, radius, center } = body
    if (runtime.resolveSystem(actor.id) !== actor || actor.status !== 'Alive') continue
    if (query.relation !== 'any' && (side === query.side) !== (query.relation === 'ally')) continue
    if (query.alive && actor.read(query.alive) <= 0) continue
    if (seen.has(actor.id)) fail('DuplicateTarget')
    seen.add(actor.id)
    const contact = sweepSphere(
      query.origin,
      query.destination ?? query.origin,
      query.radius,
      center,
      radius,
    )
    if (!contact) continue
    const [x, y, z] = center,
      [u, v, w] = query.origin
    const distance = (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2
    hits.push({
      body,
      distance,
      priority: finite(body.priority ?? 0),
      fraction: contact.fraction,
      hit: { targetId: actor.id, point: contact.point, normal: contact.normal },
    })
  }
  hits.sort(
    (a, b) =>
      (query.order === 'priority'
        ? b.priority - a.priority
        : query.order === 'contact'
          ? a.fraction - b.fraction
          : 0) ||
      a.distance - b.distance ||
      a.body.actor.id - b.body.actor.id,
  )
  return hits.slice(0, count)
}
export function confirmTarget(
  runtime: AbilityRuntime,
  owner: AbilitySystem,
  grant: Handle<'Ability'>,
  selected: AbilitySystem,
  bodies: readonly TargetBody[],
  query: TargetQuery,
  options: CastOptions = {},
): Result<Handle<'Activation'>> {
  if (runtime.resolveSystem(owner.id) !== owner) return boundary(() => reject('InvalidSource'))
  const hit = selectTargets(runtime, bodies, query).find((h) => h.body.actor === selected)?.hit
  if (!hit) return boundary(() => reject('StaleTarget'))
  return owner.tryActivate(grant, selected, {
    ...options,
    combat: { ...options.combat, origin: query.origin, hit },
  })
}
