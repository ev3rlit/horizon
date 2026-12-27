import { z } from 'zod'
import { freeze } from '../../ir/data'
import { fault } from '../../ir/fault'

/** Rendered pixels per shown pixel along each axis. The ratios are those of FSR 2.
 * A view may use any positive ratio independently of the adaptive policy. */
export const renderScales = freeze({
  native: [1, 1],
  quality: [2, 3],
  balanced: [10, 17],
  performance: [1, 2],
  ultraPerformance: [1, 3],
} as const)

// Ultra performance is an explicit authoring choice only.
export const adaptiveScales = [
  renderScales.native,
  renderScales.quality,
  renderScales.balanced,
  renderScales.performance,
] as const

const continuity = ['continuous', 'cameraCut', 'seek', 'handoff', 'worldReplaced'] as const
export type Transition = Readonly<{
  /** Use handoff only if the pose and projection are continuous across owners. */
  continuity: (typeof continuity)[number]
  time: number
  sameScope: boolean
  sameProjectionModel: boolean
  scale: readonly [number, number]
}>
export type HistoryStep = Readonly<{
  cut: boolean
  delta: number
  storage: 'reset' | 'revalidate' | 'keep'
}>

function checkTransition(sample: Transition) {
  if (!Number.isFinite(sample.time)) throw fault('time', ['time'], 'Presentation time must be finite.')
  if (!continuity.includes(sample.continuity))
    throw fault('continuity', ['continuity'], 'Unknown presentation transition.')
  if (typeof sample.sameScope !== 'boolean' || typeof sample.sameProjectionModel !== 'boolean')
    throw fault('continuity', [], 'The scope and projection comparisons must be booleans.')
  if (
    !Array.isArray(sample.scale) ||
    sample.scale.length !== 2 ||
    !sample.scale.every((x) => Number.isFinite(x) && x > 0)
  )
    throw fault('viewScale', ['scale'], 'Render scale must be a ratio of two positive numbers.')
}

/** Computes the next frame's cut and elapsed seconds from the last accepted sample.
 * A scale change alone leaves camera continuity and output-sized histories intact. */
export function historyStep(last: Transition | null, next: Transition): HistoryStep {
  checkTransition(next)
  if (last) checkTransition(last)
  if (
    !last ||
    !next.sameScope ||
    !next.sameProjectionModel ||
    next.time < last.time ||
    (next.continuity !== 'continuous' && next.continuity !== 'handoff')
  )
    return { cut: true, delta: 0, storage: 'reset' }
  const delta = next.time - last.time
  if (!Number.isFinite(delta)) throw fault('time', ['time'], 'Elapsed seconds must be finite.')
  const ratio = (t: Transition) => t.scale[0] / t.scale[1]
  return { cut: false, delta, storage: ratio(next) === ratio(last) ? 'keep' : 'revalidate' }
}

const levelSchema = z
  .int()
  .min(0)
  .max(adaptiveScales.length - 1)
/** One per-view budget. Level 0 is native and 3 is half-size. Set equal limits for a fixed scale. */
export const temporalPolicySchema = z
  .strictObject({
    targetMs: z.number().positive(),
    deviceGeneration: z.int().nonnegative(),
    initial: levelSchema.optional(),
    minLevel: levelSchema.default(0),
    maxLevel: levelSchema.default(adaptiveScales.length - 1),
  })
  .refine(({ minLevel, maxLevel, initial = minLevel }) => minLevel <= initial && initial <= maxLevel, {
    message: 'Initial level must lie in the configured interval.',
    path: ['initial'],
  })
export type TemporalPolicy = Readonly<z.input<typeof temporalPolicySchema>>
export type ScaleState = Readonly<{
  level: number
  high: number
  low: number
  sinceSwitch: number
  /** Sequence of the last cost consumed. Start at -1. */
  lastSeq: number
}>
export type ScaleCost = Readonly<{
  seq: number
  milliseconds: number | null
  targetMs: number
  level: number
}>
export type ScaleDecision = Readonly<{
  next: ScaleState
  reason: 'hold' | 'over' | 'spare' | 'missing' | 'stale'
}>

const level = (value: number) => Number.isInteger(value) && value >= 0 && value < adaptiveScales.length
const count = (value: number) => Number.isSafeInteger(value) && value >= 0

/** Chooses the next permitted render level from one completed view cost, consuming each sequence at most once.
 * Use null when the GPU time could not be measured. Shared and CPU work are budgeted separately. */
export function chooseScale(
  state: ScaleState,
  sample: ScaleCost,
  {
    minLevel = 0,
    maxLevel = adaptiveScales.length - 1,
  }: Pick<TemporalPolicy, 'minLevel' | 'maxLevel'> = {},
): ScaleDecision {
  if (
    !level(minLevel) ||
    !level(maxLevel) ||
    !level(state.level) ||
    state.level < minLevel ||
    state.level > maxLevel
  )
    throw fault('viewScale', ['level'], 'The selected scale must be in the allowed interval.')
  if (
    !count(state.high) ||
    !count(state.low) ||
    !count(state.sinceSwitch) ||
    (state.lastSeq !== -1 && !count(state.lastSeq))
  )
    throw fault('viewScale', ['state'], 'Invalid scale counters.')
  if (!count(sample.seq) || !level(sample.level))
    throw fault('viewScale', ['sample'], 'Invalid scale sample sequence or level.')
  if (!Number.isFinite(sample.targetMs) || sample.targetMs <= 0)
    throw fault('viewScale', ['targetMs'], 'The view budget must be positive and finite.')
  if (sample.level !== state.level || sample.seq <= state.lastSeq)
    return { next: state, reason: 'stale' }
  const lastSeq = sample.seq
  if (sample.milliseconds === null || !Number.isFinite(sample.milliseconds) || sample.milliseconds < 0)
    return { next: { ...state, high: 0, low: 0, lastSeq }, reason: 'missing' }

  const ratio = sample.milliseconds / sample.targetMs
  const high = ratio > 1.05 ? state.high + 1 : 0
  const low = ratio < 0.8 ? state.low + 1 : 0
  const sinceSwitch = state.sinceSwitch + 1
  if (sinceSwitch >= 12) {
    const move = high >= 3 && state.level < maxLevel ? 1 : low >= 30 && state.level > minLevel ? -1 : 0
    if (move !== 0)
      return {
        next: { level: state.level + move, high: 0, low: 0, sinceSwitch: 0, lastSeq },
        reason: move > 0 ? 'over' : 'spare',
      }
  }
  return { next: { level: state.level, high, low, sinceSwitch, lastSeq }, reason: 'hold' }
}
