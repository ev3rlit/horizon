import { EngineFault, issue } from '../result.js'

export type Verdict = 'met' | 'missed' | 'unknown' | 'pending'
export type GoalMode = 'at' | 'reach' | 'maintain'
export type GoalSample = Readonly<{
  run?: string
  generation?: number
  target?: string
  clock?: string
  goal?: string
  version?: number
  subject?: string
  revision?: number
  commit: number
  timeUs: number
  condition: boolean | null
}>

/** Require every goal and constraint, preserving unresolved evidence unless a violation is proven. */
export function combineVerdicts(values: readonly Verdict[]): Verdict {
  if (values.includes('missed')) return 'missed'
  if (values.includes('pending')) return 'pending'
  if (!values.length || values.some((value) => value !== 'met')) return 'unknown'
  return 'met'
}

function invalid(path: (number | string)[]): never {
  throw new EngineFault(issue('goal.boundary', { path }))
}

/**
 * Judge the starting state and each subsequent commit up to an inclusive deadline.
 * The first sample anchors the window at time zero. Only the owner may seal it after
 * all commits at the deadline have been processed. Missing evidence is never false.
 */
export function judgeGoal(
  mode: GoalMode,
  samples: readonly GoalSample[],
  throughUs: number,
  closed: boolean,
): Verdict {
  if (!['at', 'reach', 'maintain'].includes(mode)) invalid(['mode'])
  if (!Number.isSafeInteger(throughUs) || throughUs < 0) invalid(['throughUs'])
  if (typeof closed !== 'boolean') invalid(['closed'])
  if (!Array.isArray(samples)) invalid(['samples'])
  let missing = samples[0]?.timeUs !== 0
  let witnessed = false
  let last: boolean | null = null
  let identified: GoalSample | undefined
  for (let i = 0; i < samples.length; i++) {
    const sample: GoalSample = samples[i]
    if (!sample || typeof sample !== 'object' || Array.isArray(sample)) invalid(['samples', i])
    const { commit, timeUs, condition } = sample
    const previous = samples[i - 1]
    for (const key of ['run', 'target', 'clock', 'subject', 'goal'] as const) {
      const value = sample[key]
      if (value !== undefined && (typeof value !== 'string' || !value.length || value.length > 256))
        invalid(['samples', i, key])
    }
    for (const key of ['generation', 'revision', 'version'] as const) {
      const value = sample[key]
      if (value !== undefined && (!Number.isSafeInteger(value) || value < (key === 'version' ? 1 : 0)))
        invalid(['samples', i, key])
    }
    for (const key of ['run', 'generation', 'target', 'clock', 'subject', 'revision'] as const) {
      if (sample[key] !== samples[0][key]) invalid(['samples', i, key])
    }
    // A gap may omit the predicate, but any identity it retains must still match.
    if (condition !== null || sample.goal !== undefined || sample.version !== undefined) {
      identified ??= sample
      for (const key of ['goal', 'version'] as const) {
        if (sample[key] !== identified[key]) invalid(['samples', i, key])
      }
    }
    if (!Number.isSafeInteger(commit) || commit < 0 || (previous && previous.commit >= commit))
      invalid(['samples', i, 'commit'])
    if (!Number.isSafeInteger(timeUs) || timeUs < 0 || (previous && previous.timeUs > timeUs))
      invalid(['samples', i, 'timeUs'])
    if (condition !== null && typeof condition !== 'boolean') invalid(['samples', i, 'condition'])
    if (previous && commit !== previous.commit + 1 && previous.timeUs <= throughUs) {
      missing = true
      last = null
    }
    if (timeUs > throughUs) continue
    last = condition
    missing ||= condition === null
    witnessed ||= condition === (mode === 'reach')
  }
  if (mode === 'at') {
    if (!closed) return 'pending'
    return last === null ? 'unknown' : last ? 'met' : 'missed'
  }
  if (witnessed) return mode === 'reach' ? 'met' : 'missed'
  if (!closed) return 'pending'
  if (missing) return 'unknown'
  return mode === 'reach' ? 'missed' : 'met'
}
