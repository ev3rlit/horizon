import type { Id, InputValue, Plan, Update } from '../ir/types'

/** Pixel sizes that relative extents refer to. */
export type SurfaceSizes = Readonly<{
  render: readonly [number, number]
  output: readonly [number, number]
}>
export type ResourceSize =
  | Readonly<{ kind: 'texture'; width: number; height: number; depth: number; mips: number }>
  | Readonly<{ kind: 'buffer'; count: number }>

/** Sizes that a host gives to the external textures it fills, by resource id. */
export type ExternalSizes = Readonly<
  Record<Id, Readonly<{ width: number; height: number; depth: number }>>
>

/** Part of a target in texels. `z` counts slices or layers. */
export type Box = Readonly<{
  x: number
  y: number
  z: number
  width: number
  height: number
  depth: number
}>

/** One completed content of a resource and the storage copy that holds it. */
export type StoredResult = Readonly<{ copy: number; frame: number; time: number; scale: number }>
export type ResourceState = Readonly<{
  size: ResourceSize
  /** Completed contents that are still readable, newest first. */
  results: readonly StoredResult[]
  /** The copy a cycle is still building, invisible to everyone outside it. */
  work: Readonly<{ copy: number; scale: number }> | null
  /** The copy a pass spread over frames replaces while it reads it. */
  source: number | null
  /** Counts the frames in which the visible content changed. */
  revision: number
}>
/** Input values a cycle keeps from its first part to its last. */
export type Captured = Readonly<{
  frame: number
  time: number
  inputs: Readonly<Record<Id, InputValue>>
  levers: Readonly<Record<Id, number>>
  /** Revisions of the resources that the cycle reads from outside. */
  revisions: Readonly<Record<Id, number>>
}>
export type CycleState = Readonly<{
  /** Next part to run, or 0 while idle. */
  part: number
  /** Period of the last start of a `frequency` cycle. */
  tick: number | null
  captured: Captured | null
  /** What the newest complete result was made from. */
  completed: (Captured & { readonly sequence?: number }) | null
  /** Passes that did run since the cycle began. */
  ran: readonly Id[]
  /** Seconds over which consumers blend from the previous result to the newest. */
  blend: number
  /** Frames for which the budget kept this cycle from running. */
  waiting: number
}>
/** Everything that has to survive between frames. It is data and is never changed in place. */
export type ScheduleState = Readonly<{
  plan: Plan
  frame: number | null
  /** Frame of the last cut. Older results are not valid as history. */
  cut: number
  resources: Readonly<Record<Id, ResourceState>>
  cycles: Readonly<Record<Id, CycleState>>
}>

export type StepRead = Readonly<{
  resource: Id
  /** Copy for `<as>`. For a blended read this is the older of the two results. */
  copy: number
  /** Copy for `<as>_next`. Equal to `copy` when there is nothing to blend. */
  next: number
  /** `mix_<as>`: 0 shows `copy`, 1 shows `next`. */
  mix: number
  /** `valid_<as>`. Always true for a read without `previous`. */
  valid: boolean
  /** Part of the width and height that the copy was rendered with. */
  scale: number
}>
export type StepTarget = Readonly<{
  resource: Id
  copy: number
  load: 'clear' | 'load' | 'discard'
  /** Channels, or the depth, for the load operation `clear`. */
  clear?: readonly number[]
}>

export type PassStep = Readonly<{
  kind: 'pass'
  pass: Id
  /** Index into `plan.passes`. */
  index: number
  /** Parallel to `PlannedPass.reads`. Null for an absent optional resource. */
  reads: readonly (StepRead | null)[]
  /** Parallel to `PlannedPass.writes`. `clear` appears only for `raster` and `fragment`. */
  writes: readonly StepTarget[]
  depth?: StepTarget
  /** Parallel to `PlannedPass.sources`. */
  sources: readonly Readonly<{ resource: Id; copy: number }>[]
  /** Every input that the pass, its modules and its draw refer to. */
  inputs: Readonly<Record<Id, InputValue>>
  /** Uniform values replaced by levers, by uniform name. */
  uniforms: Readonly<Record<string, number>>
  /** Rendered size of the targets of an image or raster pass, and null for other passes. It is
   * smaller than the textures under a `scale` lever. */
  viewport: Readonly<{ width: number; height: number }> | null
  /** What to render in this frame, inside the viewport: all of it, or one part of a cycle. For
   * an image pass `z` and `depth` name the slices or layers. */
  region: Box | null
  /** The frame whose view and inputs the pass must use. Older than this frame for the later
   * parts of a cycle, so a host keeps the view block of the frame a cycle began in. */
  captured: number
}>
export type Step =
  | PassStep
  /** Fills a copy that a skipped pass would have written. Null means all mips or layers. */
  | Readonly<{
      kind: 'clear'
      resource: Id
      copy: number
      mip: number | null
      layer: number | null
      value: readonly number[]
    }>
  /** Copies the whole resource, so that a cycle can change a part of it out of sight. */
  | Readonly<{ kind: 'duplicate'; resource: Id; from: number; to: number }>

export type FrameRequest = Readonly<{
  /** View time in seconds. */
  time: number
  delta: number
  /** Counts rendered frames. A jump means that history was not continued. */
  frame: number
  /** Stable display sequence reported externally when the host reserves private frame identifiers. */
  sequence?: number
  cut?: boolean
  inputs?: Readonly<Record<Id, InputValue>>
  sizes: SurfaceSizes
  /** Actual sizes of external textures, which may be smaller than the document declares. */
  external?: ExternalSizes
  /** Resources whose storage lost its content since the last frame, for example because the
   * host had to make it again. Changes of a texture size are noticed without it. */
  lost?: readonly Id[]
  /** Values by lever id. A lever that is left out keeps its initial value. */
  levers?: Readonly<Record<Id, number>>
  /** Most cycle parts to run in this frame. The first result of a cycle ignores it, because
   * its consumers would otherwise read storage that nobody has written. */
  budget?: number
  /** 'dependency' spends available parts on linked frequency cycles in producer order.
   * Independent cycles and the default 'paced' spread work across each period. */
  cycleOrder?: 'paced' | 'dependency'
}>
export type PassState = 'ran' | 'part' | 'fresh' | 'disabled' | 'outOfRange'
/** A proposed cycle transition. Only a submitted frame advances the host's counters. */
export type CycleDecision = Readonly<{
  id: Id
  update: Update['kind']
  reason: 'first' | 'continue' | 'fresh' | 'budget' | 'reader' | 'producer' | Update['kind']
  /** Work done and budget spent. First results are not charged. */
  parts: number
  charged: number
  /** Part, period and last completed frame after this transition. */
  part: number
  tick: number | null
  completed: number | null
}>
export type ScheduledFrame = Readonly<{
  decisions: readonly CycleDecision[]
  steps: readonly Step[]
  /** Every pass of the plan in order, with the reason when it did not run. */
  passes: readonly Readonly<{ pass: Id; state: PassState }>[]
  sizes: Readonly<Record<Id, ResourceSize>>
  /** The copy that holds the newest content of each resource after this frame. */
  current: Readonly<Record<Id, number>>
  state: ScheduleState
}>
