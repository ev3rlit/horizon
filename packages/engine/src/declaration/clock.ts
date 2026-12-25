/**
 * Choose how time advances in a world: fixed rate, variable, manual steps or scaled.
 * @module
 */
import type { ClockPolicy } from '../worlds/definition.js'
import { clockEditSchema } from './schema.js'
import { check } from './data.js'
import { freeze } from '../declarations.js'
export type Policy = Readonly<{ kind: 'clock'; value: Partial<ClockPolicy> }>
export function define(options: Partial<ClockPolicy>): Policy {
  check(options)
  return freeze({ kind: 'clock', value: clockEditSchema.parse(options) })
}
export const fixed = (hz = 60, source: ClockPolicy['source'] = 'virtual') =>
  define({ mode: 'fixed', hz, source })
export const manual = (hz = 60) => fixed(hz, 'manual')
export const variable = (source: ClockPolicy['source'] = 'virtual') =>
  define({ mode: 'variable', source })
export const scale = (scale: number) => define({ scale })
