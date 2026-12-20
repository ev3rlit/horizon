/** Every scheduled wait has room for one further day in integer microseconds. */
export const maxDurationSeconds = 86_400
export const lastSimulationTick = Number.MAX_SAFE_INTEGER - maxDurationSeconds * 1e6
export const isDuration = (value: number) => value >= 0 && value <= maxDurationSeconds
export const ticks = (seconds: number) => Math.round(seconds * 1e6)

/** Authored keys and intervals must land on a tick. Allow only the
 * representation error of a whole microsecond expressed in seconds. */
export function exactTicks(seconds: number) {
  const raw = seconds * 1e6
  const value = Math.round(raw)
  return Number.isSafeInteger(value) && Math.abs(raw - value) <= Number.EPSILON * Math.abs(raw)
    ? value
    : undefined
}

/** Index after the last start at or before a tick. Equal ticks retain
 * declaration order. A prefix bound allows incremental timeline edits. */
export function through(starts: Float64Array, tick: number, hi = starts.length) {
  let lo = 0
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (starts[mid] <= tick) lo = mid + 1
    else hi = mid
  }
  return lo
}
