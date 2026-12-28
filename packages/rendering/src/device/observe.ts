import type { FrameTiming, TimingObservation } from './types'

/** At 1024 WebGPU pass pairs, even 64 readbacks fit in one MiB. */
export function timingCapacity(value = 4): number {
  if (!Number.isInteger(value) || value < 1 || value > 64)
    throw new RangeError('timingCapacity must be an integer from 1 to 64')
  return value
}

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
