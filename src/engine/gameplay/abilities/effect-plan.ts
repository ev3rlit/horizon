import type { Effect, View } from './runtime.js'
import { checkedIncrement, finite, reject, fail, type Handle } from './contracts.js'
import { curveValue, type Magnitude, type DefinitionRegistry } from './definitions.js'
import { clamp } from './attributes.js'

/** Shared by deadline preflight and committed execution. A period at the
 * expiration boundary still observes the current stack and captured view. */
export function reached(now: number, due: number) {
  // Scale epsilon first. Multiplying MAX_VALUE by eight overflows, making
  // every distant deadline (including idle clock guards) appear due.
  return (
    now >= due ||
    (Number.isFinite(due) && due - now <= Math.max(Math.abs(now), Math.abs(due)) * (8 * Number.EPSILON))
  )
}
interface TimedTransition {
  kind: 'Period' | 'Expire'
  due: number
}
export function nextTimed(effect: Effect, target: number): TimedTransition | undefined {
  let period: number | undefined
  if (effect.period !== null && !effect.inhibited) {
    period = finite(effect.start + effect.nextPeriod * effect.period)
    if (period <= finite(effect.start + (effect.nextPeriod - 1) * effect.period))
      fail('TimeResolutionExceeded')
  }
  if (
    period !== undefined &&
    reached(target, period) &&
    (effect.expiresAt === null || reached(effect.expiresAt, period))
  )
    return { kind: 'Period', due: period }
  if (effect.expiresAt !== null && reached(target, effect.expiresAt))
    return { kind: 'Expire', due: effect.expiresAt }
  return undefined
}
export function modifierContributions(effect: Effect) {
  return effect.definition.data.stacking.scaleModifiers
    ? effect.contributions
    : effect.contributions.slice(0, 1)
}
export function retainContributions(
  effect: Effect,
  contributions: readonly Handle<'Contribution'>[],
): Effect {
  const retained = new Set(contributions.map((c) => c.id))
  return {
    ...effect,
    contributions,
    spent: new Map([...effect.spent].filter(([key]) => retained.has(Number(key.split(':')[0])))),
  }
}
export function timedStep(effect: Effect, transition: TimedTransition): Effect | undefined {
  if (transition.kind === 'Period') return { ...effect, nextPeriod: checkedIncrement(effect.nextPeriod) }
  const policy = effect.definition.data.stacking.expiration
  if (policy === 'ClearAll') return undefined
  const contributions =
    policy === 'RemoveOneAndRefresh' ? effect.contributions.slice(1) : effect.contributions
  if (!contributions.length) return undefined
  const expiresAt = finite(transition.due + effect.duration!)
  if (expiresAt <= transition.due) fail('TimeResolutionExceeded')
  return { ...retainContributions(effect, contributions), expiresAt }
}
export function evaluate(
  m: Magnitude,
  level: number,
  caller: Readonly<Record<string, number>>,
  source: View | undefined,
  target: View,
  custom: (ref: import('./definitions.js').ExtensionReference) => number,
  curves: Pick<DefinitionRegistry, 'curve'>,
): number {
  let n: number
  if (m.kind === 'Scalar') n = m.value
  else if (m.kind === 'Custom') n = finite(custom(m.extension))
  else if (m.kind === 'SetByCaller') {
    const value = Object.hasOwn(caller, m.tag) ? caller[m.tag] : m.defaultValue
    if (value === undefined) fail('MissingSetByCaller', m.tag)
    n = finite(value)
  } else {
    const view = m.from === 'Source' ? source : target
    if (!view) reject('InvalidSource')
    const a = view.attributes[m.attribute]
    if (!a) fail('MissingAttribute', m.attribute)
    if ((m.value === 'Maximum' || m.value === 'Missing') && a.max === undefined)
      fail('MissingMaximum', m.attribute)
    const value =
      m.value === 'Current'
        ? a.current
        : m.value === 'Base'
          ? a.base
          : m.value === 'Bonus'
            ? finite(a.current - a.base)
            : m.value === 'Maximum'
              ? a.max!
              : Math.max(0, finite(a.max! - a.current))
    n = finite(finite(m.coefficient * finite(value + m.preAdd)) + m.postAdd)
  }
  if (m.levelScale) n = finite(n * m.levelScale[Math.min(level - 1, m.levelScale.length - 1)]!)
  else if (m.curve !== undefined) n = finite(n * curveValue(curves.curve(m.curve), level))
  return clamp(n, m.minimum, m.maximum)
}
