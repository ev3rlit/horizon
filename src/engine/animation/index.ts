export {
  keyframe,
  linear,
  smoothStep,
  hold,
  track,
  trackResult,
  loop,
  once,
  pingPong,
  trackSchema,
  inspectTrack,
  compileTrack,
  compileTrackResult,
  type Keyframe,
  type Track,
  type TrackPlan,
} from './track.js'
export { sampleTrack } from '../composition/algebra.js'

export type { TrackPreview } from './curve.js'

export {
  channel,
  clip,
  clipResult,
  clipSchema,
  compileClip,
  compileClipResult,
  inspectClip,
  type Channel,
  type Clip,
  type ClipPlan,
  type Pose,
} from './clip.js'
