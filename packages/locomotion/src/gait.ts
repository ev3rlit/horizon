/** Declare a periodic gait and sample its support phases. @module */
import * as time from 'everlight-engine/time/interval'
export type Limb = Readonly<{ key: string; offset: number; duty: number }>
export type Gait = Readonly<{ hz: number; limbs: readonly Limb[] }>
/** Define a phase offset and duty fraction for a named limb. */
export function limb(key: string, offset: number, duty = 0.5) {
  if (!key || !(offset >= 0 && offset < 1 && duty > 0 && duty < 1)) throw RangeError('gait.limb')
  return { key, offset, duty }
}
/** Create a periodic gait with distinct limb keys and positive frequency. */
export function define(hz: number, limbs: readonly Limb[]): Gait {
  if (
    !(hz > 0 && Number.isFinite(hz)) ||
    !limbs.length ||
    new Set(limbs.map((l) => l.key)).size !== limbs.length
  )
    throw RangeError('gait.invalid')
  return { hz, limbs: limbs.map((l) => limb(l.key, l.offset, l.duty)) }
}
/** Resolve the limb cycle fraction at a given time. */
export function phase(g: Gait, l: Limb, t: number) {
  if (!Number.isFinite(t) || !Number.isFinite(g.hz) || g.hz <= 0) throw RangeError('gait.phase')
  return time.loop(t * g.hz + l.offset, 1)
}
/** Select planted limbs up to the exclusive lift-off boundary. */
export function stance(g: Gait, t: number) {
  return g.limbs.filter((l) => phase(g, l, t) < l.duty).map((l) => l.key)
}
/** Select the complement of the stance phase. */
export function swing(g: Gait, t: number) {
  return g.limbs.filter((l) => phase(g, l, t) >= l.duty).map((l) => l.key)
}
