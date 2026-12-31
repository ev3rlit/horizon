import type { Buffer, Document, HostPass, Id, InputValue, Plan, Texture } from '../ir/types'
import type { Device, FrameTiming, Pixels, Rect } from '../device/types'
import type { ViewCamera as Camera, RenderWorld } from '../scene/types'
import type { CycleDecision, FrameRequest, StepRead } from '../compile/types'

export type { InputValue } from '../ir/types'

export type DisplayIdentity = Readonly<{ sequence: number; view: string; lease: number }>

/** What a host operation may see and do. Writes are limited to declared resources. */
export interface HostContext {
  /** Bound before any input is resolved, absent during probes and ordinary frames. */
  readonly display?: DisplayIdentity
  readonly device: Device
  readonly plan: Plan
  readonly world: RenderWorld
  readonly camera: Camera
  readonly time: number
  readonly delta: number
  readonly frame: number
  readonly renderSize: readonly [number, number]
  readonly outputSize: readonly [number, number]
  /** False on the first frame and after a cut, a change of the output size or of the world, like
   * `view.historyValid`. */
  readonly historyValid: boolean
  /** The pass that runs this operation, with the values its uniforms have now. Null while the
   * module answers an input. */
  readonly running: Readonly<{
    pass: HostPass
    uniforms: Readonly<Record<string, InputValue>>
  }> | null
  /** Private to one module and one view (or one world), and survives between frames. A lost
   * device takes it along, because it may describe what was on the GPU. */
  state<T>(scope: 'view' | 'world', create: () => T): T
  /**
   * Commit CPU cache updates when the host adopts this frame.
   * Failed frames discard the callback and adoption does not wait for GPU completion.
   */
  afterSubmit(notify: (ran?: (pass: Id) => boolean) => void): void
  /** Resolve an optional provider without suppressing errors thrown by that provider. */
  optionalInput(id: Id): InputValue | undefined
  input(id: Id): InputValue
  resource(id: Id): Texture | Buffer
  /**
   * Track resource storage generation to invalidate cached uploads after content loss.
   * Re-upload in full on change. Growth that preserves data keeps the same generation.
   * @returns null for an unknown resource, zero before allocation, otherwise the storage generation.
   */
  generation(id: Id): number | null
  /**
   * Upload a view at a byte offset in a buffer declared for writing by the running host pass.
   * Writes are immediate by default and fail outside an operation or for an undeclared target.
   * @param later - Queue a budgeted upload and keep the data immutable until the final write calls this callback.
   * Losing the storage generation discards pending writes without calling it.
   */
  writeBuffer(id: Id, offset: number, data: ArrayBufferView, later?: () => void): void
  /** Upload a pixel region of a texture declared in the running host pass's writes.
   * Layer and mip default to zero. Dimensions and offsets refer to the selected mip.
   * With `later`, keep the data immutable until delivery, as for `writeBuffer`. */
  writeTexture(
    id: Id,
    region: Readonly<{
      x: number
      y: number
      layer?: number
      mip?: number
      width: number
      height: number
    }>,
    data: ArrayBufferView,
    later?: () => void,
  ): void
  /** Adds to a metric of this frame, e.g. `render.culling.visible`. */
  measure(name: string, value: number): void
  /** The latest delivery of a readback pass, with the frame it was made in. */
  readback(to: Id): Readonly<{ frame: number; pixels: Pixels }> | null
}

export type TextureSize = Readonly<{ width: number; height: number; depth: number }>
/** Trusted code that a document refers to by id. A document stays data; the host decides
 * which operations it offers. */
export type HostModule = Readonly<{
  far?: import('../far/session/binding').FarBinding
  /** Optional cold-start fill of inactive persistent far buffers. No draw is
   * submitted until the complete ranges have been delivered and verified. */
  prefill?(
    context: HostContext,
    budget: import('../representation/residency').Residency,
    storage: (id: 'far.assets' | 'far.instances') => Readonly<{
      generation: number
      write(offset: number, data: Uint8Array): void
    }>,
  ): void
  id: Id
  /** Runs before scheduling, and once more before a new document or world takes effect, with
   * fresh view and world state. Each id must be unique among the modules of a renderer. */
  inputs?: Readonly<Record<Id, (context: HostContext) => InputValue>>
  /** Answers inputs whose ids depend on the world or the document. */
  input?: (id: Id, context: HostContext) => InputValue | undefined
  /** Actual sizes of external textures. The document declares the largest. */
  sizes?: Readonly<Record<Id, (context: HostContext) => TextureSize>>
  operations?: Readonly<Record<Id, (context: HostContext) => void>>
  /** Drop private per-eye subscriptions when a view closes or loses its device. */
  releaseView?: (state: unknown) => void
}>

export type RendererOptions = Readonly<{
  /** Share one hard upload allowance with representation pages. Groups open their own
   * sequence. Before a standalone render call residency.begin(sequence) explicitly. */
  residency?: import('../representation/residency').Residency
  /** Rebind the shared upload allowance to the recovered device before reviving any views. */
  recoverResidency?: (device: Device) => import('../representation/residency').Residency
  /** Share identical packed scene vertices inside this permission and quality domain. */
  sharedVertices?: import('./vertices').VertexSharing
  execution?: import('../ir/types').ExecutionPolicy
  /** Opt in to device-wide deformation retention limits and completion tracking. */
  deformationRetention?: import('./deformation-retention').DeformationRetention
  device: Device
  /** Default: `sceneHost()` alone. */
  modules?: readonly HostModule[]
  /** Bytes that writes with `later` may take per frame. Default 16 MiB. */
  uploadBudget?: number
  /** Makes a new device after the old one was lost. Views are then rebuilt on it. Without it
   * they throw `render.deviceLost`. */
  recover?: (reason: string) => Promise<Device>
}>
export type ViewOptions = Readonly<{
  id: string
  world: RenderWorld
  document: Document
  camera: Camera
  /** Output size in pixels. */
  size: readonly [number, number]
  /** Render size as a ratio of the output size. */
  scale?: readonly [number, number]
  /** Moves the camera within a pixel, for features that collect samples over time. Default: on
   * when a program of the document reads `view.jitter`. */
  jitter?: boolean
  /** Gives every resource its own storage, so that `capture` can read all of them. */
  retain?: boolean
  /** Shows the view in a part of a canvas of this size, whose top left corner is at `x`, `y`.
   * Views that are rendered in the same task then share the canvas, later ones on top. Default:
   * the canvas takes the size of the view. */
  place?: Readonly<{ x: number; y: number; canvas: readonly [number, number] }>
  /** Most parts of cycles to run per frame, over all cycles. The first result of a cycle does not
   * count, because its readers have nothing older to show. Default: no limit. */
  cycleBudget?: number
  /** Choose producer order for linked frequency cycles. The default is paced. */
  cycleOrder?: FrameRequest['cycleOrder']
  /** Hears how far the pipelines of a document are, when it is compiled for the first time, for a
   * change, a debug view or a new device. Until all are there the view draws what it drew before. */
  progress?: (state: CompileProgress) => void
  /** Observe each completed readback from an accepted submission while its plan is current.
   * Deliveries may be out of order. The observer owns a copy of the pixels. Host operations
   * still see only the newest result through HostContext.readback. */
  onReadback?: (
    result: Readonly<{ view: string; frame: number; submission: number; to: Id; pixels: Pixels }>,
  ) => void
}>
/** Pipelines of a document that are ready to draw, out of all it needs. */
export type CompileProgress = Readonly<{ done: number; total: number }>
/** Everything a view needs, in one value. Tools load a file whose default export is one. */
export type RenderScene = Readonly<{
  document: Document
  world: RenderWorld
  camera: Camera
  /** Output size in pixels. */
  size?: readonly [number, number]
  /** Render size as a ratio of the output size. */
  scale?: readonly [number, number]
  /** Default: `sceneHost()` alone. */
  modules?: readonly HostModule[]
  /** What is different in a frame, counted from 0. */
  at?: (frame: number) => Readonly<{ world?: RenderWorld; camera?: Camera; cut?: boolean }>
}>
export type FrameInput = Readonly<{ time: number; delta: number; cut?: boolean }>

export type ViewChange = Partial<Omit<ViewOptions, 'id' | 'world'>> &
  (
    | { world?: RenderWorld; sceneUpdate?: never }
    | { world?: never; sceneUpdate: import('../scene/changes').SceneUpdate }
  )
export interface RenderView {
  readonly id: string
  /** Starts at one and advances on renderer device replacement. */
  readonly deviceGeneration: number
  readonly plan: Plan
  /** Changes parts of the view. A new document is compiled first, and everything that came
   * with it takes effect in one frame; until then the old picture stays. Without a document
   * the change shows in the next frame. A world is shared by all views that show its id. */
  update(change: ViewChange): Promise<void>
  render(frame: FrameInput): void
  /** Reads what a resource holds after the last frame. Fails when another resource has reused
   * its storage since; see `ViewOptions.retain`. */
  capture(resource: Id, options?: Readonly<{ mip?: number; layer?: number; region?: Rect }>): Promise<Pixels>
  /** Shows a debug view instead of the final image, or the final image for null. */
  show(view: Id | null): Promise<void>
  setLever(id: Id, value: number): void
  inspect(): ViewReport
  dispose(): void
}
export type ViewReport = Readonly<{
  far?: import('../far/session/types').FarReport
  work?: import('./work').FrameWork
  submission?: number
  id: string
  /** Counts view schedule candidates and successful submissions, never GPU completion. */
  execution: Readonly<{
    plans: number
    submitted: number
    adopted: number
    warnings: readonly string[]
    cycles: readonly CycleDecision[]
    /** Time in seconds and input revisions of the last complete sample of each periodic job. */
    completions?: readonly Readonly<{
      id: Id
      capturedTime: number
      age: number
      inputRevisions: Readonly<Record<Id, number>>
    }>[]
    /** Periodic inputs of other passes in dependency mode, including both completed copies. */
    reads?: readonly (StepRead & {
      readonly pass: Id
      readonly producer: Id
      readonly reader: Id | null
      readonly revision: number
    })[]
  }>
  world: string
  frame: number
  renderSize: readonly [number, number]
  outputSize: readonly [number, number]
  /** What the last frame did with each pass, and why it was skipped. */
  passes: readonly Readonly<{
    pass: Id
    feature: Id
    state: 'ran' | 'part' | 'fresh' | 'disabled' | 'outOfRange'
    cpu: number
    gpu: number | null
  }>[]
  resources: readonly Readonly<{
    id: Id
    type: string
    size: readonly number[]
    mips?: number
    format?: string
    lifetime: string
    /** Computed from the description. The API does not reveal real residency. */
    estimatedBytes: number
    producers: readonly Id[]
    consumers: readonly Id[]
    sharedWith: readonly Id[]
  }>[]
  /** The original device submission as well as the view-local frame number. */
  timing: (FrameTiming & { submission?: number; deviceGeneration?: number }) | null
  metrics: Readonly<Record<string, number>>
}>
export interface Renderer {
  readonly device: Device
  /** Compiles a document and resolves when every pipeline of it is there. Nothing touches the canvas
   * before the first `render` of the view, and no frame is ever drawn with a part of the document.
   * Drivers of WebGL 2 finish some of the work in the first frame, so a page that hides its loading
   * screen waits for `device.idle()` after it. */
  view(options: ViewOptions): Promise<RenderView>
  dispose(): void
}
