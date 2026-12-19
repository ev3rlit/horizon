type Interval = Readonly<{ min: number; max: number }>
export function finiteSpan({ min, max }: Interval) {
  return min < max && Number.isFinite(max - min)
}

// Canonicalize negative zero so an evaluated value survives JSON round trips.
export const canonical = (value: number) => (value === 0 ? 0 : value)

/** Both intervals have a positive finite span, and value belongs to from.
 * Evaluating the slope first can overflow even for finite spans. */
export function interpolateRange(value: number, from: Interval, to: Interval) {
  if (value === from.min) return canonical(to.min)
  if (value === from.max) return canonical(to.max)
  const fraction = (value - from.min) / (from.max - from.min)
  return canonical(Math.max(to.min, Math.min(to.max, to.min + fraction * (to.max - to.min))))
}
