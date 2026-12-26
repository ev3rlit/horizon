import { op, type Operand, type Operation } from '../composition/record-language.js'
import { port, type Ports } from '../composition/record-plan.js'
import { lower } from '../composition/record-tree.js'
import type { Processor } from '../composition/processor.js'
import type { AbilityRuntime, AbilitySystem, CastOptions } from './abilities/runtime.js'
import type { Result } from './abilities/contracts.js'
import { selectTargets, type TargetQuery, type TargetBody } from './abilities/targeting.js'

type Owner = string | number
type Grant = string | number
function system(api: AbilityRuntime, id: Owner) {
  const current = typeof id === 'string' ? api.actor(id) : api.resolveSystem(id)
  if (!current) throw Error('Missing actor ' + id)
  return current
}
function grant(owner: AbilitySystem, key: Grant) {
  const handle =
    typeof key === 'string' ? owner.readGrants({ definition: key })[0] : owner.readGrants()[key]
  if (!handle) throw Error('Missing ability ' + key)
  return handle
}
function take<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw Error(JSON.stringify(result))
  return result.value
}
type Body = Omit<TargetBody, 'actor'> & { actor: Owner; row: unknown }

/** No retained actor handles. Resolve identities against this branch, including
 * after restore or rollback. Numeric grants address ordered loadout slots. */
export function gameplayPorts(runtime: Processor<AbilityRuntime>): Ports {
  const reads = [runtime.id]
  function query<A extends unknown[]>(
    arity: A['length'],
    fn: (api: AbilityRuntime, ...args: A) => unknown,
  ) {
    return port<A>('query', { reads }, arity, (get) => fn.bind(null, get(runtime)))
  }
  function command<A extends unknown[]>(
    arity: A['length'],
    fn: (api: AbilityRuntime, ...args: A) => unknown,
  ) {
    return port<A>('command', { reads, writes: reads, emits: [runtime.id + '.notices'] }, arity, (get) =>
      fn.bind(null, get(runtime)),
    )
  }
  return {
    actorId: query(1, (api, id: Owner) => system(api, id).id),
    ownerCount: query(0, (api) => api.resources().owners),
    attributeBase: query(2, (api, id: Owner, key: string) => system(api, id).readBase(key)),
    attribute: query(2, (api, id: Owner, key: string) => system(api, id).read(key)),
    activation: query(3, (api, id: Owner, key: Grant, target: Owner | null) => {
      const owner = system(api, id)
      return owner.readActivation(grant(owner, key), target === null ? undefined : system(api, target))
    }),
    cooldown: query(2, (api, id: Owner, key: Grant) => {
      const owner = system(api, id)
      return owner.readCooldown(grant(owner, key))
    }),
    targets: query(2, (api, bodies: Body[], query: TargetQuery) =>
      selectTargets(
        api,
        bodies.map((b) => ({ ...b, actor: system(api, b.actor) })),
        query,
      ).map((h) => h.body.row),
    ),
    spawn: command(1, (api, set: string) => take(api.createSystem([set])).id),
    retire: command(1, (api, id: Owner) => take(system(api, id).dispose())),
    base: command(3, (api, id: Owner, key: string, value: number) =>
      take(system(api, id).setBase(key, value)),
    ),
    grant: command(2, (api, id: Owner, key: string) => take(system(api, id).grant(key))),
    apply: command(3, (api, id: Owner, key: string, source: Owner | null) =>
      take(system(api, id).apply(key, source === null ? {} : { source: system(api, source) })),
    ),
    retract: command(3, (api, id: Owner, source: Owner, tag: string) =>
      take(system(api, id).removeEffects({ sourceId: system(api, source).id, grantedTag: tag })),
    ),
    activate: command(
      4,
      (api, id: Owner, key: Grant, target: Owner | null, options: CastOptions | null) => {
        const owner = system(api, id)
        return take(
          owner.tryActivate(
            grant(owner, key),
            target === null ? undefined : system(api, target),
            options ?? {},
          ),
        )
      },
    ),
  }
}

/** Read an attribute of an actor in an operation. The ability runtime stays the only place that
 * combines modifiers. Pass gameplayPorts to compile and the processor of the world to the
 * context. */
export const readAttribute = (
  actor: Operand<Owner>,
  attribute: string,
  kind: 'current' | 'base' = 'current',
): Operation<number> => op(kind === 'base' ? 'attributeBase' : 'attribute', lower(actor), attribute)
