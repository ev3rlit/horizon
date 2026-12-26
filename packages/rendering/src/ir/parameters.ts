import type { Parameter } from './types'

/** Says how a value breaks the rules of its parameter, or returns null. */
export function violation(item: Parameter, value: unknown): string | null {
  const bounded = (number: unknown): string | null => {
    if (typeof number !== 'number' || !Number.isFinite(number)) return 'must be a finite number'
    if (item.minimum !== undefined && number < item.minimum) return `must be at least ${item.minimum}`
    if (item.maximum !== undefined && number > item.maximum) return `must be at most ${item.maximum}`
    return null
  }
  if (item.type === 'text') return typeof value === 'string' ? null : 'must be text'
  if (item.type === 'boolean') return typeof value === 'boolean' ? null : 'must be true or false'
  if (item.type === 'choice')
    return item.choices?.includes(value as string)
      ? null
      : `must be one of ${(item.choices ?? []).join(', ')}`
  if (item.type === 'color' || item.type === 'vector') {
    if (!Array.isArray(value)) return 'must be a list of numbers'
    if (item.type === 'color') {
      if (value.length !== 3 && value.length !== 4) return 'must have 3 or 4 components'
    } else {
      const length = Array.isArray(item.value) ? item.value.length : 0
      if (value.length !== length) return `must have ${length} components`
    }
    return value.map(bounded).find(Boolean) ?? null
  }
  const problem = bounded(value)
  if (problem) return problem
  return item.type === 'integer' && !Number.isInteger(value) ? 'must be an integer' : null
}
