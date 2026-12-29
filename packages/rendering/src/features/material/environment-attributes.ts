import { fail } from '../../ir/fault'
import { saturateMask, maskPoint } from './image-channel'
import { whole, within } from './node'
import type { MaterialEnvironmentEvent } from './environment'

/** Minimal committed read and observe interface of AbilitySystem. The rendering package
 * neither imports gameplay runtime code nor installs observers when a definition is compiled. */
type AttributeActor = {
  snapshot(): { readonly attributes: Readonly<Record<string, { readonly current: number }>> }
  observe(callback: () => void): { readonly status: string; readonly value?: () => void }
}
export type MaterialAttributeBinding = Readonly<{
  source: string
  attribute: Extract<MaterialEnvironmentEvent, { kind: 'gas' }>['attribute']
  range: readonly [number, number]
  /** A decrease in a bound value creates a spatial damage event as well as a scalar reading. */
  impact?: Readonly<{ at: readonly [number, number]; radius: number }>
}>

/** Drain committed changes exactly once at the host tick boundary. Each binding contributes
 * its initial value and only changed values thereafter. Replaying the log needs no live actor. */
export function connectMaterialAttributes(
  actor: AttributeActor,
  bindings: readonly MaterialAttributeBinding[],
) {
  const rows = structuredClone(bindings)
  for (const {
    range: [min, max],
    source,
    impact,
  } of rows) {
    if (!source || !(Number.isFinite(min) && Number.isFinite(max) && max > min))
      fail('material.attribute', [source], 'An attribute binding needs a finite, increasing range')
    if (impact) {
      maskPoint.parse(impact.at)
      within(impact.radius, 'radius', 1e-8, 2)
    }
  }
  const previous: number[] = []
  const queue: MaterialEnvironmentEvent[] = []
  let lastTick = 0,
    disposed = false
  function sample() {
    if (disposed) return
    const { attributes } = actor.snapshot()
    rows.forEach(({ source, attribute, range: [min, max], impact }, i) => {
      const current = attributes[source]?.current
      // An attribute may be removed dynamically, for example when retiring an actor.
      if (!Number.isFinite(current)) {
        if (previous[i] === undefined)
          fail('material.attribute', [source], 'Attribute missing from initial actor snapshot')
        return
      }
      const value = saturateMask((current - min) / (max - min)),
        before = previous[i]
      if (value === before) return
      queue.push({ kind: 'gas', attribute, value, tick: 0 })
      if (impact && before > value)
        queue.push({ kind: 'impact', tick: 0, amount: before - value, ...impact })
      previous[i] = value
    })
  }
  sample()
  const subscription = actor.observe(sample)
  if (subscription.status !== 'Succeeded' || !subscription.value)
    return fail('material.attribute', ['observe'], 'Could not observe the selected actor')
  const close = subscription.value
  return {
    drain(tick: number): MaterialEnvironmentEvent[] {
      whole(tick, 'tick', Math.max(1, lastTick), Number.MAX_SAFE_INTEGER)
      lastTick = tick
      return queue.splice(0).map((event) => ({ ...event, tick }))
    },
    dispose() {
      if (!disposed) {
        disposed = true
        close()
      }
    },
  }
}
