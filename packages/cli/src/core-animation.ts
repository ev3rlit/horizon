// Public animation and composition entry points, also used by the packaged CLI.
export {
  blendTreeSchema,
  type BlendPreview,
  compileBlendTreeResult,
  inspectBlendTree,
  channel,
  clip,
  clipSchema,
  type ClipPlan,
  compileClipResult,
  inspectClip,
  compileTrackResult,
  hold,
  linear,
  smoothStep,
  track,
  inspectTrack,
  sampleTrack,
  trackSchema,
  type Pose,
  type TrackPreview,
} from '../../../src/engine/animation/index.js'
export { gameTime } from '../../../src/engine/composition/index.js'
