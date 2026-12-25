import { fail, reject } from '../../composition/command-boundary.js'
export * from '../../composition/command-boundary.js'
export { freeze } from '../../declarations.js'
export function record(value: unknown, path = ''): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    fail('InvalidObject', path)
  return value as Record<string, unknown>
}
export function keys(value: Record<string, unknown>, allowed: readonly string[], path = '') {
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) fail('UnknownField', `${path}.${key}`)
}
export function array(value: unknown, path = ''): readonly unknown[] {
  if (!Array.isArray(value)) fail('InvalidArray', path)
  return value
}
export function choice<T extends string>(value: unknown, values: readonly T[], path = ''): T {
  if (!values.includes(value as T)) fail('InvalidEnum', path)
  return value as T
}
const handleBrand: unique symbol = Symbol('AbilityHandle')
export type HandleKind = 'Effect' | 'Contribution' | 'Tag' | 'Ability' | 'Activation' | 'Set' | 'Cue'
export interface Handle<K extends HandleKind = HandleKind> {
  readonly systemId: number
  readonly generation: number
  readonly id: number
  readonly kind: K
  readonly [handleBrand]: symbol
}
export function makeHandle<K extends HandleKind>(
  owner: symbol,
  systemId: number,
  id: number,
  kind: K,
): Handle<K> {
  return Object.freeze(
    Object.defineProperty({ systemId, id, generation: 1, kind }, handleBrand, { value: owner }),
  ) as Handle<K>
}
export function checkHandle<K extends HandleKind>(
  handle: Handle,
  systemId: number,
  kind: K,
  known: WeakSet<Handle<K>>,
  owner: symbol,
) {
  if (!handle || handle.systemId !== systemId || (handle[handleBrand] && handle[handleBrand] !== owner))
    reject('ForeignHandle')
  if (handle.kind !== kind || !known.has(handle as Handle<K>)) reject('StaleHandle')
}
