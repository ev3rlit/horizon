/** Declare clip markers and query events in a directed time interval. @module */
import * as time from 'everlight-engine/time/interval'
import type {
  MotionClip,
  MotionMarker,
  MarkerRule,
  EventPayload,
  MotionCandidate,
} from './marker-types.js'
export type { MotionClip, MotionMarker } from './marker-types.js'

/** Capture a named marker at a finite, nonnegative time in seconds. */
export function marker(id: string, at: number) {
  if (!id || !Number.isFinite(at) || at < 0) throw RangeError('motion.marker')
  return { id, at }
}
/** Declare a plain payload rule, or query crossing candidates in directed order without executing any effects. */
export function event(marker: MotionMarker, payload: EventPayload): MarkerRule
export function event(c: MotionClip, a: number, b: number): MotionMarker[]
export function event(
  c: MotionClip,
  a: number,
  b: number,
  rules: readonly MarkerRule[],
): MotionCandidate[]
export function event(
  c: MotionClip | MotionMarker,
  a: number | EventPayload,
  b?: number,
  rules?: readonly MarkerRule[],
): MarkerRule | MotionMarker[] | MotionCandidate[] {
  if ('id' in c && typeof a !== 'number') {
    if (
      !c.id ||
      c.at < 0 ||
      !Number.isFinite(c.at) ||
      !a ||
      Object.getPrototypeOf(a) !== Object.prototype ||
      Object.values(a).some(
        (v) => !(v === null || typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v)),
      )
    )
      throw RangeError('motion.rule')
    return Object.freeze({ marker: Object.freeze({ ...c }), payload: Object.freeze({ ...a }) })
  }
  if (
    !('markers' in c) ||
    typeof a !== 'number' ||
    b === undefined ||
    !Number.isFinite(a) ||
    !Number.isFinite(b)
  )
    throw RangeError('motion.window')
  const hits = c.markers
    .filter((m) => time.window(a, b, m.at))
    .sort((x, y) => (a < b ? x.at - y.at : y.at - x.at))
  if (!rules) return hits
  const byId = new Map<string, EventPayload>()
  for (const { marker, payload } of rules) {
    if (byId.has(marker.id) || !c.markers.some((m) => m.id === marker.id && m.at === marker.at))
      throw RangeError('motion.rule')
    byId.set(marker.id, event(marker, payload).payload)
  }
  return hits.filter((m) => byId.has(m.id)).map((m) => Object.freeze({ ...m, payload: byId.get(m.id)! }))
}
