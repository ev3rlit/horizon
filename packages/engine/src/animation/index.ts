/**
 * Keyframe tracks, clips, blend trees, skeletons and inverse kinematics, with playback controlled
 * by game events.
 * @module
 */
export * from './source.js'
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
export type { BlendPreview } from './profile.js'
export type { BlendChannel } from './blend.js'
export { marker, markerSchema, type Marker } from './marker.js'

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
  type ClipSignals,
  type Pose,
} from './clip.js'
export {
  blendTree,
  blendTreeSchema,
  blendAt,
  blendTreeResult,
  compileBlendTree,
  compileBlendTreeResult,
  inspectBlendTree,
  type BlendPlan,
  type BlendStop,
  type BlendTree,
} from './tree.js'

export {
  controlSchema,
  playheadSchema,
  playhead,
  playheadResult,
  playWhen,
  pauseWhen,
  resumeWhen,
  stopWhen,
  seekWhen,
  compilePlayhead,
  compilePlayheadResult,
  type Control,
  type Playhead,
  type PlayheadPlan,
} from './playhead.js'

export {
  skeleton,
  skeletonResult,
  joint,
  drive,
  turn,
  offset,
  slide,
  skeletonSchema,
  type Direction,
  type Drive,
  type JointStep,
  type Joint,
  type JointTransform,
  type Skeleton,
  type JointPose,
  type PoseInputs,
} from './joint.js'
export {
  compileSkeleton,
  compileSkeletonResult,
  inspectSkeleton,
  type SkeletonPlan,
} from './skeleton.js'
export { space, type Space } from '../space.js'

export {
  rig,
  rigResult,
  constrain,
  constrainResult,
  rigSchema,
  compileRig,
  compileRigResult,
  inspectRig,
  type Rig,
  type RigPlan,
  type RigBinding,
  type RigTrace,
  type JointBuffer,
} from './rig.js'

export {
  twoBone,
  twoBoneSchema,
  reach,
  constraintSchema,
  type TwoBone,
  type OutsideReach,
  type Reach,
  type Constraint,
  type ConstraintStep,
  type ConstraintResult,
} from './constraints.js'

export {
  projectOn,
  alignToNormal,
  footIK,
  projectionSchema,
  type Projection,
  type Projected,
  type ContactSample,
} from './projection.js'
