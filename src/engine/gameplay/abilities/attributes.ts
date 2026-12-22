import { fail, finite, freeze } from './contracts.js'
import type { AttributeDefinition, Operation, Threshold } from './definitions.js'
export interface AttributeValue {
  readonly base: number
  readonly current: number
  readonly min?: number
  readonly max?: number
}
export type AttributeSnapshot = Readonly<Record<string, AttributeValue>>
export interface ResolvedModifier {
  readonly attribute: string
  readonly operation: Operation
  readonly magnitude: number
}
export type ModifierGroups = ReadonlyMap<string, readonly ResolvedModifier[]>
export const clamp = (n: number, min?: number, max?: number) =>
  Math.max(min ?? -Infinity, Math.min(max ?? Infinity, finite(n)))
export function aggregate(base: number, mods: readonly ResolvedModifier[]): number {
  let add = 0,
    multiplyAdditive = 0,
    divideAdditive = 0,
    product = 1,
    final = 0,
    override: number | undefined
  for (const m of mods) {
    const n = finite(m.magnitude)
    switch (m.operation) {
      case 'Add':
        add = finite(add + n)
        break
      case 'Multiply':
        if (n < 0) fail('InvalidMultiplier')
        product = finite(product * n)
        break
      case 'MultiplyAdditive':
        multiplyAdditive = finite(multiplyAdditive + n - 1)
        break
      case 'DivideAdditive':
        divideAdditive = finite(divideAdditive + n - 1)
        break
      case 'AddFinal':
        final = finite(final + n)
        break
      case 'Override':
        override = n
        break
    }
  }
  const divisor = finite(1 + divideAdditive)
  if (divisor <= 0) fail('InvalidDivisor')
  const total = finite(
    finite(finite(finite(base + add) * finite(1 + multiplyAdditive)) / divisor) * product,
  )
  const result = finite(total + final)
  return override ?? result
}
export class AttributeModel {
  readonly definitions: readonly AttributeDefinition[]
  readonly thresholds: readonly {
    attribute: string
    key: string
    rule: Threshold
  }[]
  #lastSnapshot = new WeakMap<ModifierGroups, AttributeSnapshot>()
  constructor(definitions: readonly AttributeDefinition[]) {
    const byId = new Map(definitions.map((d) => [d.id, d]))
    if (byId.size !== definitions.length) fail('DuplicateAttribute')
    const visiting = new Set<string>(),
      visited = new Set<string>(),
      ordered: AttributeDefinition[] = []
    const visit = (id: string) => {
      if (visiting.has(id)) fail('MaximumCycle')
      if (visited.has(id)) return
      const d = byId.get(id)
      if (!d) fail('MissingAttribute', id)
      visiting.add(id)
      if (d.maximumAttribute) {
        if (byId.get(d.maximumAttribute)?.kind === 'Meta') fail('InvalidMetaMaximum')
        visit(d.maximumAttribute)
      }
      visiting.delete(id)
      visited.add(id)
      ordered.push(d)
    }
    for (const d of definitions) visit(d.id)
    this.definitions = freeze(ordered)
    this.thresholds = freeze(
      ordered.flatMap((d) =>
        d.thresholds.map((rule, i) => ({
          attribute: d.id,
          key: `${d.id}:${i}`,
          rule,
        })),
      ),
    )
  }
  thresholdTags(attributes: AttributeSnapshot, previous: ReadonlyMap<string, string>) {
    if (!this.thresholds.length && !previous.size) return previous
    const next = new Map<string, string>()
    const prior = previous.entries()
    let same = true
    for (const { attribute, key, rule } of this.thresholds) {
      const value = attributes[attribute]
      if (!value) fail('InvalidMetaThreshold')
      let n = value.current
      if (rule.mode === 'RatioOfMaximum') {
        if (value.max === undefined || value.max <= 0) fail('MissingMaximum', attribute)
        n /= value.max
      }
      if (rule.comparison === 'AtOrBelow' ? n <= rule.value : n >= rule.value) {
        next.set(key, rule.tag)
        const entry = prior.next().value
        if (!entry || entry[0] !== key || entry[1] !== rule.tag) same = false
      }
    }
    return same && next.size === previous.size ? previous : next
  }
  stage(
    previous: AttributeSnapshot | undefined,
    modifiers: ModifierGroups = new Map(),
    bases: ReadonlyMap<string, number> = new Map(),
    ranges: ReadonlyMap<string, { min?: number; max?: number }> = new Map(),
  ): AttributeSnapshot {
    const next: Record<string, AttributeValue> = Object.create(null)
    const sameModifiers = previous !== undefined && this.#lastSnapshot.get(modifiers) === previous
    for (const id of [...bases.keys(), ...ranges.keys(), ...modifiers.keys()])
      if (!this.definitions.some((d) => d.id === id && d.kind !== 'Meta')) fail('MissingAttribute', id)
    for (const d of this.definitions) {
      if (d.kind === 'Meta') continue
      const prior = previous?.[d.id],
        range = ranges.get(d.id),
        min = range ? range.min : (prior?.min ?? d.min)
      // Static bounds and dynamic maximum must not overwrite each other.
      let max = range ? range.max : d.max
      if (d.maximumAttribute) max = Math.min(max ?? Infinity, next[d.maximumAttribute]!.current)
      if (max !== undefined && min !== undefined && max < min) fail('InvalidRange', d.id)
      let base = bases.get(d.id) ?? prior?.base ?? d.base
      if (
        prior &&
        !bases.has(d.id) &&
        d.maximumChange === 'KeepRatio' &&
        prior.max !== undefined &&
        prior.max > 0 &&
        max !== undefined &&
        max !== prior.max
      )
        base = finite((base * max) / prior.max)
      base = clamp(base, min, max)
      if (sameModifiers && prior?.base === base && prior.min === min && prior.max === max) {
        next[d.id] = prior
        continue
      }
      next[d.id] = {
        base,
        current: clamp(aggregate(base, modifiers.get(d.id) ?? []), min, max),
        min,
        max,
      }
    }
    this.#lastSnapshot.set(modifiers, next)
    return freeze(next)
  }
}
