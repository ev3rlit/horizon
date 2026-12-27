import type { FrameTiming, TimingObservation } from './types'

/** An observer must never turn a successful submit into an apparent failure. */
export function observeTiming(onTiming?: (observation: TimingObservation) => void) {
  return {
    measured(timing: FrameTiming, elapsed?: TimingObservation['elapsed']) {
      if (onTiming) queueMicrotask(() => onTiming(elapsed ? { ...timing, elapsed } : timing))
    },
    missing(
      frame: number,
      missing: NonNullable<TimingObservation['missing']>,
      elapsed?: TimingObservation['elapsed'],
    ) {
      if (onTiming)
        queueMicrotask(() =>
          onTiming({ frame, missing, gpu: null, passes: [], ...(elapsed && { elapsed }) }),
        )
    },
  }
}
