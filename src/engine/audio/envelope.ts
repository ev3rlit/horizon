/** One arc of the unit sphere, heading to a single stem. The origin can
 * itself be any interrupted mix. Positive gains times a common factor
 * preserve the relative levels of all stems other than the destination. */
export type Transition = Readonly<{
  output: number
  route: string
  tick: number
  length: number
  target: number
  from: readonly number[]
  angle: number
}>

export function angleTo(from: readonly number[], target: number) {
  // atan2 retains the angle when a nearly complete fade already rounds to
  // 1 in the target channel. acos(from[target]) would discard the tails.
  return Math.atan2(Math.hypot(...from.filter((_, i) => i !== target)), from[target])
}

export function gainsAt(part: Transition | undefined, tick: number, gains: Float64Array) {
  const target = part?.target ?? 0
  if (!part || tick >= part.tick + part.length || !part.angle) {
    gains.fill(0)
    gains[target] = 1
    return 1
  }
  const elapsed = tick - part.tick
  if (!elapsed) {
    gains.set(part.from)
    return 0
  }
  const progress = elapsed / part.length
  const remaining = (1 - progress) * part.angle
  const scale = Math.sin(remaining) / Math.sin(part.angle)
  for (let slot = 0; slot < gains.length; slot++) gains[slot] = part.from[slot] * scale
  gains[target] = Math.cos(remaining)
  return progress
}
