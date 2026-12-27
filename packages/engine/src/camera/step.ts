import { evaluate, type Rig, type Control, type RigState, type Observation } from './index.js'
import { ok, type Result } from '../cinematic/result.js'

/** A closed input on the 120 Hz rig clock. */
export type RigSample = Readonly<{
  rig: Rig
  observation: Observation
  controls: Omit<Control, 'seq' | 'dt'>
}>

/** Consume the same closed inputs in a display session or a standalone replay. */
export function stepRig(sample: RigSample, tick: number, state?: RigState): Result<RigState> {
  const pose = evaluate(
    sample.rig,
    sample.observation,
    {
      ...sample.controls,
      seq: tick,
      dt: state && tick > state.seq ? 1 / 120 : 0,
    },
    state,
  )
  return pose.ok ? ok(pose.value.state) : pose
}
