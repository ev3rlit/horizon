/**
 * Declare map and array types for structured component data.
 * @module
 */
import type { KeyType, StoredType, ValueType } from './composition/schema.js'

type MapType = Extract<StoredType, { type: 'map' }>
type ArrayType = Extract<StoredType, { type: 'array' }>

/** Map keys keep their type in the portable [key, value] representation. */
export const map = (
  key: KeyType,
  value: ValueType,
  options: Omit<MapType, 'type' | 'key' | 'value'> = {},
): MapType => ({ type: 'map', key, value, ...options })

export const array = (
  element: ValueType,
  options: Omit<ArrayType, 'type' | 'element'> = {},
): ArrayType => ({ type: 'array', element, ...options })
