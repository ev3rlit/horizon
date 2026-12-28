import { accumulatePass, temporalResolve } from '../../features/temporal/resolve'
import { historyStep, type Transition } from '../../features/temporal/policy'
import { override } from '../../ir/compose'
import { defineFeature } from '../../ir/feature'
import { fail } from '../../ir/fault'
import { rank, unit, type UV, type RGB } from './sampling'

/** Same resolver and public options. The extra input is a current/previous RGBA8 token.
 * Zero is reserved for ordinary, non-participating geometry on both frames. */
export const farTemporalResolve = defineFeature({
  ...temporalResolve,
  build: (options) => [temporalResolve.build(options), override(accumulatePass(options, 'far.owner'))],
})

/** A separate clock per view, advanced only by an accepted receipt. */
type SampleFrame = Transition & { size: UV; generation: number; lineage: string }
export type AcceptedSample = Readonly<{ frame: SampleFrame; submission: number; phase: number }>
export function nextSample(last: AcceptedSample | null, next: SampleFrame) {
  if (next.scale[0] !== next.scale[1])
    fail('farScale', ['surface', 'scale'], 'Native resolution is required.')
  const step = historyStep(last?.frame ?? null, next)
  const reset =
    !last ||
    step.cut ||
    last.frame.lineage !== next.lineage ||
    last.frame.generation !== next.generation ||
    last.frame.size[0] !== next.size[0] ||
    last.frame.size[1] !== next.size[1]
  const phase = reset ? 0 : (last.phase + 1) % 64
  return {
    phase,
    reset,
    accept(submission: number): AcceptedSample {
      if (
        !Number.isSafeInteger(submission) ||
        submission < 0 ||
        (last && last.frame.generation === next.generation && submission <= last.submission)
      )
        fail('farReceipt', ['surface', 'submission'], 'Expected a new accepted submission.')
      return { frame: next, submission, phase }
    },
  }
}

/** Allocate only after full material point identity comparison. IDs never wrap while history lives. */
export function historyTokens() {
  const codes = new Map<string, number>()
  return (owner: string, revision: number, point: string) => {
    if (!owner || !point || !Number.isSafeInteger(revision) || revision < 0)
      fail('farToken', ['surface', 'history'], 'Invalid material point revision.')
    const key = JSON.stringify([owner, revision, point])
    if (!codes.has(key)) {
      if (codes.size === 0xffffffff)
        fail('farToken', ['surface', 'history'], 'Reset token storage and history together.')
      codes.set(key, codes.size + 1)
    }
    return codes.get(key)!
  }
}
export function motion(now: UV, previous: UV | null): UV | null {
  return previous ? [now[0] - previous[0], now[1] - previous[1]] : null
}
export function reproject(now: UV, delta: UV | null): UV | null {
  const previous = motion(now, delta)
  return previous?.every((x) => x >= 0 && x < 1) ? previous : null
}

type Past = { token: number; depth: number; value: RGB; weight: number }
export function accumulate(
  sample: RGB,
  token: number,
  depth: UV,
  mean: RGB,
  deviation: RGB,
  taps: readonly Past[],
  clip = 1.25,
) {
  if (
    !token ||
    !taps.length ||
    taps.some((t) => t.token !== token || t.depth < depth[0] || t.depth > depth[1] || !(t.weight > 0))
  )
    return { value: sample, weight: 1 }
  const weight = taps.reduce((n, t) => n + t.weight, 0)
  const channel = (i: number) => {
    const past = taps.reduce((n, t) => n + t.value[i] * t.weight, 0) / weight
    const limited = Math.max(
      mean[i] - clip * deviation[i],
      Math.min(mean[i] + clip * deviation[i], past),
    )
    return (sample[i] + limited * weight) / (1 + weight)
  }
  return { value: [channel(0), channel(1), channel(2)] as RGB, weight: 1 + weight }
}
export function chooseOwner(
  oldHit: boolean,
  newHit: boolean,
  progress: number,
  pixel: UV,
  seed: number,
  phase: number,
  mode: 'stochastic' | 'dither' | 'step',
) {
  const t = unit(progress, 'progress')
  if (!oldHit || !newHit) return newHit ? 'new' : oldHit ? 'old' : 'empty'
  if (mode === 'step') return t === 1 ? 'new' : 'old'
  return rank(pixel, mode === 'dither' ? 0 : phase, seed, 1) < t ? 'new' : 'old'
}
export function slide(
  current: RGB,
  parent: RGB,
  amount: number,
  previous: readonly [RGB, RGB, number] | null,
) {
  const interpolate = (a: RGB, b: RGB, t: number): RGB => {
    unit(t, 'morph')
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])]
  }
  return {
    now: interpolate(current, parent, amount),
    previous: previous ? interpolate(...previous) : null,
  }
}
