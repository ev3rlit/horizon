import type { RigState } from '../camera/index.js'
import { stepRig, type RigSample } from '../camera/step.js'
import { fail, ok, type Result } from '../cinematic/result.js'
import { checkpoint, seek, type Checkpoint, type ReplayStamp } from './clock.js'

export type { RigSample } from '../camera/step.js'
export type RigReplay = Readonly<{
  stamp: ReplayStamp
  samples: readonly (RigSample | null)[]
  points?: readonly Checkpoint<RigState | null>[]
  signal?: AbortSignal
}>

/** Restore a 24 fps output frame from closed 120 Hz inputs with no event or output port.
 * Only successfully replayed whole seconds produce new checkpoints. A failed or cancelled
 * attempt publishes neither the partial camera state nor any checkpoint.
 */
export function restoreRig(
  frame: number,
  replay: RigReplay,
): Result<{
  from: number
  tick: number
  state: RigState
  points: readonly Checkpoint<RigState | null>[]
}> {
  if (!Number.isSafeInteger(frame) || !Number.isSafeInteger(frame * 5) || frame < 0)
    return fail('range', ['frame'])
  if (replay.signal?.aborted) return fail('cancelled')
  const { stamp, samples, signal, points = [] } = replay
  const made: Checkpoint<RigState | null>[] = []
  const step = (state: RigState | null, tick: number): Result<RigState> => {
    const sample = samples[tick]
    if (!sample) return fail('missing', ['samples', tick])
    if (sample.observation.generation !== stamp.generation) return fail('generation', ['samples', tick])
    const next = stepRig(sample, tick, state ?? undefined)
    if (next.ok && tick % 120 === 0) made.push(checkpoint(stamp, tick, next.value))
    return next
  }
  const restored = seek<RigState | null>(frame * 5, {
    stamp,
    initial: null,
    points,
    signal,
    step(state, tick) {
      if (!state) {
        if (tick !== 1) return fail('checkpoint', ['tick'])
        const first = step(null, 0)
        if (!first.ok) return first
        state = first.value
      }
      return step(state, tick)
    },
  })
  if (!restored.ok) return restored
  const { from, tick, state } = restored.value
  if (state === null && tick !== 0) return fail('checkpoint', ['state'])
  const final = state ? ok(state) : step(null, 0)
  if (!final.ok) return final
  if (final.value.seq !== tick || final.value.generation !== stamp.generation)
    return fail('checkpoint', ['state'])
  return ok({ from, tick, state: final.value, points: Object.freeze(made) })
}
