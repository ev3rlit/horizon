type Interval = Readonly<{ min: number; max: number }>
export function finiteSpan({ min, max }: Interval) {
  return min < max && Number.isFinite(max - min)
}

// Canonicalize negative zero so an evaluated value survives JSON round trips.
export const canonical = (value: number) => (value === 0 ? 0 : value)

/** Finite endpoints and a fraction in [0, 1]. Evaluating opposite signs
 * separately avoids overflowing the span and losing a small far endpoint. */
export function interpolateWithin(a: number, b: number, t: number) {
  if (a === b || t === 0) return a
  if (t === 1) return b
  if (a === -b) return canonical((2 * t - 1) * b)
  const value = Math.sign(a) !== Math.sign(b) ? a * (1 - t) + b * t : a + (b - a) * t
  return canonical(Math.min(Math.max(a, b), Math.max(Math.min(a, b), value)))
}

// New blend declarations approach the nearest endpoint. Track version 1
// and the extrapolating math.interpolate keep their original rounding.
export function blendWithin(a: number, b: number, weight: number) {
  return weight > 0.5 ? interpolateWithin(b, a, 1 - weight) : interpolateWithin(a, b, weight)
}

/** Both intervals have a positive finite span, and value belongs to from.
 * Evaluating the slope first can overflow even for finite spans. */
export function interpolateRange(value: number, from: Interval, to: Interval) {
  if (value === from.min) return canonical(to.min)
  if (value === from.max) return canonical(to.max)
  const fraction = (value - from.min) / (from.max - from.min)
  return canonical(Math.max(to.min, Math.min(to.max, to.min + fraction * (to.max - to.min))))
}
