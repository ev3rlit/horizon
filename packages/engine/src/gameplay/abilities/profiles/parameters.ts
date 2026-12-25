import { array, choice, fail, reject, finite, freeze, keys } from '../contracts.js'
import { query, tag, type TagQuery } from '../tags.js'
import type { AttributeSnapshot, AttributeValue } from '../attributes.js'
export type Parameters = Readonly<Record<string, unknown>>
export function fields(p: Parameters, names: readonly string[]) {
  keys(p, names, 'parameters')
}
export function number(
  p: Parameters,
  name: string,
  fallback?: number,
  min = -Infinity,
  max = Infinity,
): number {
  const value = p[name] === undefined ? fallback : p[name]
  const n = finite(value, name)
  if (n < min || n > max) fail('InvalidParameter', name)
  return n
}
export function optionalNumber(
  p: Parameters,
  name: string,
  min = -Infinity,
  max = Infinity,
): number | undefined {
  return p[name] === undefined ? undefined : number(p, name, undefined, min, max)
}
export function id(p: Parameters, name: string): string {
  return tag(p[name])
}
export function optionalId(p: Parameters, name: string): string | undefined {
  return p[name] === undefined ? undefined : id(p, name)
}
export function bool(p: Parameters, name: string, fallback = false): boolean {
  if (p[name] === undefined) return fallback
  if (typeof p[name] !== 'boolean') fail('InvalidParameter', name)
  return p[name]
}
export function enumeration<T extends string>(
  p: Parameters,
  name: string,
  values: readonly T[],
  fallback?: T,
): T {
  return choice(p[name] ?? fallback, values, name)
}
export function tags(p: Parameters, name: string): readonly string[] {
  return array(p[name] ?? [], name).map(tag)
}
export function tagQuery(p: Parameters, name: string): TagQuery {
  return query(p[name] ?? { op: 'Any' })
}
export function configured<T>(parse: (parameters: Parameters) => T): (parameters: Parameters) => T {
  const cache = new WeakMap<object, T>()
  return (p) => {
    let config = cache.get(p)
    if (config === undefined) {
      config = freeze(parse(p))
      cache.set(p, config)
    }
    return config
  }
}
export function attribute(values: AttributeSnapshot | undefined, id: string): AttributeValue {
  if (!values) reject('InvalidSource')
  const value = values[id]
  if (!value) fail('MissingAttribute', id)
  return value
}
export type AttributeRead = 'Current' | 'Base' | 'Bonus' | 'Maximum' | 'Missing'
export function read(value: AttributeValue, mode: AttributeRead): number {
  if (mode === 'Current') return value.current
  if (mode === 'Base') return value.base
  if (mode === 'Bonus') return finite(value.current - value.base)
  if (value.max === undefined) fail('MissingMaximum')
  return mode === 'Maximum' ? value.max : Math.max(0, finite(value.max - value.current))
}
export const clamp01 = (n: number) => Math.max(0, Math.min(1, finite(n)))
