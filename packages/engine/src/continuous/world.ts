import { freeze } from '../declarations.js'
import type { WorldPlan, WorldHandle, WorldRuntime, WorldOutput, WorldHost } from '../worlds/index.js'
import { ensure } from './branch.js'

/** Capture a supported committed state and restore it into an independent capability scope.
 * No original listeners, routes, sinks or credentials are transferred. */
export function openAuthoringWorld<T, U = unknown>(
  plan: WorldPlan,
  source: WorldRuntime<T>,
  origin: WorldHandle,
  id: string,
  options: {
    context?: 'pin' | 'resolve'
    assets?: Pick<WorldHost<U>, 'load'>
    effects?: 'record' | 'deny'
    limit?: number
  } = {},
) {
  ensure(
    options.effects === undefined || options.effects === 'record' || options.effects === 'deny',
    'effects',
  )
  const limit = options.limit ?? 256
  ensure(Number.isSafeInteger(limit) && limit > 0, 'limit')
  const snapshot = source.snapshot(origin)
  ensure(snapshot.mode === 'live', 'prediction')
  const inputs = plan.ir.contexts.inputs
  const inherited = inputs.map(({ id }) => {
    const { value, provider } = source.inspectContext(id, origin)
    return { id, value, provider }
  })
  const context =
    options.context === 'resolve'
      ? snapshot.context
      : { ...snapshot.context, ...Object.fromEntries(inherited.map((c) => [c.id, c.value])) }
  const runtime = plan.create<U>({ load: options.assets?.load })
  const effects: WorldOutput[] = []
  try {
    const world = runtime.restore({ ...snapshot, context }, id)
    const differences = inherited
      .map((c) => ({ ...c, current: runtime.inspectContext(c.id, world).value }))
      .filter((c) => c.current !== c.value)
    const record = options.effects !== 'deny'
    let lost = 0
    runtime.subscribe(world, (output) => {
      if (record) {
        if (effects.length === limit) {
          effects.shift()
          lost++
        }
        effects.push(output)
      }
    })
    return Object.freeze({
      runtime,
      world,
      snapshot,
      context: freeze({ inherited, differences }),
      effects: () => ({ events: effects.slice(), lost }),
      close: () => runtime.close(),
    })
  } catch (e) {
    runtime.close()
    throw e
  }
}
