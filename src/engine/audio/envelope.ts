import { freeze } from '../declarations.js'
import type { MusicPlan } from './music.js'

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
  return gainsAfter(part, part ? tick - part.tick : 0, gains)
}

/** Audio can address fractional ticks. Subtract the start while the sample
 * index is still integer so that a late seek never rounds a short fade. */
export function gainsAfter(part: Transition | undefined, elapsed: number, gains: Float64Array) {
  const target = part?.target ?? 0
  if (!part || elapsed >= part.length || !part.angle) {
    gains.fill(0)
    gains[target] = 1
    return 1
  }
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

/** The initial score and the first recorded frame use the same envelope. */
export function frameAt(
  music: MusicPlan,
  active: Transition | undefined,
  tick: number,
  gains: Float64Array,
) {
  const progress = gainsAt(active, tick, gains)
  return freeze({
    time: tick / 1e6,
    ...(active ? { output: active.output } : {}),
    target: music.stems[active?.target ?? 0].id,
    progress,
    gains: Array.from(gains),
  })
}
