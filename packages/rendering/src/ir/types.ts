/** The data every layer of the package agrees on. A document holds what should be
 * drawn; a plan holds how it will run on one set of capabilities. Both survive JSON,
 * so nothing here may refer to a GPU object, a closure or a graphics API. */

/** Dotted lower-camel name, e.g. `scene.depth` or `volume.groundFog`. */
export type Id = string

// ---------------------------------------------------------------- values

export type ValueType =
  | 'f32'
  | 'i32'
  | 'u32'
  | 'vec2f'
  | 'vec3f'
  | 'vec4f'
  | 'vec2i'
  | 'vec3i'
  | 'vec4i'
  | 'vec2u'
  | 'vec3u'
  | 'vec4u'
  | 'mat3x3f'
  | 'mat4x4f'
  | `array<vec4f,${number}>`
  | `array<mat4x4f,${number}>`

/** A value that the host supplies again for every frame and view, e.g. `sun.direction`. */
export type Input = Readonly<{ kind: 'input'; id: Id }>
/** What the host may supply for an input. */
export type InputValue = number | readonly number[] | Float32Array | Int32Array | Uint32Array
export type Value = number | readonly number[]
/** `unit` is documentation for people and tools. Nothing converts or compares it. */
export type Uniform = Readonly<{ type: ValueType; value: Value | Input; unit?: string }>
export type Uniforms = Readonly<Record<string, Uniform>>

// ---------------------------------------------------------------- resources

export type ColorFormat =
  | 'r8unorm'
  | 'rg8unorm'
  | 'rgba8unorm'
  | 'rgba8unorm-srgb'
  | 'rgb10a2unorm'
  | 'r16float'
  | 'rg16float'
  | 'rgba16float'
  | 'r32float'
  | 'rg32float'
  | 'rgba32float'
  | 'r32uint'
  | 'rg32uint'
  | 'rgba32uint'
  | 'rgba8uint'
export type DepthFormat = 'depth32float' | 'depth16unorm'
export type Format = ColorFormat | DepthFormat

/** `render` is the internal resolution of the view, `output` the size it is shown at.
 * Any other `to` names a texture. Scales are ratios of integers: size = ceil(n * a / b). */
export type Extent =
  | Readonly<{ kind: 'fixed'; width: number; height: number; depth?: number }>
  | Readonly<{
      kind: 'relative'
      to: 'render' | 'output' | Id
      scale: readonly [number, number]
      /** Slices of a 3D texture or layers of an array. */
      depth?: number
    }>

export type Lifetime =
  /** Alive between its first and last use in one frame; storage may be shared. */
  | Readonly<{ kind: 'transient' }>
  /** Kept until the end of the frame, so tools can read it. */
  | Readonly<{ kind: 'frame' }>
  /** The last `frames` completed results stay readable through `Read.previous`. */
  | Readonly<{ kind: 'history'; frames: number }>
  /** Kept until the view or its world is released. Its writers are never culled by age. What
   * several views share cannot take its size from one of them, so it needs a fixed size. */
  | Readonly<{ kind: 'persistent'; scope: 'view' | 'world' | 'shared' }>
  /** Filled by a host pass, for example with an uploaded asset or the GPU scene. In the scope of
   * a world or of all views, the host pass may belong to the document of another view. */
  | Readonly<{ kind: 'external'; scope: 'view' | 'world' | 'shared' }>

/** Typed channel meanings in storage order. Descriptive text is independent. */
export type Channel = Readonly<{ quantity: Id; encoding: Id; space: Id }>
/** A field's result and the domain of its query position. */
export type FieldMeaning = Readonly<{
  quantity: Id
  unit: string
  width: number
  space: 'world' | 'world-xz'
  range: readonly [number, number]
}>
export type Texture = Readonly<{
  kind: 'texture'
  id: Id
  description?: string
  format: Format
  size: Extent
  shape?: '2d' | '2d-array' | '3d' | 'cube'
  /** A number, or `full` for the whole chain. */
  mips?: number | 'full'
  lifetime: Lifetime
  /** Optional allocation charged against the named execution sub-budget. */
  budget?: 'cache' | 'work'
  /** Ordered steps at which passes may change this texture. See `Write.stage`. */
  stages?: readonly string[]
  /** Continuous depth attachment. Only the first submitted writer clears. */
  depthChain?: Readonly<{ stages: readonly string[]; initial: number }>
  /** What a texel means, e.g. `scene-linear radiance`, `reversed depth`, `m/s`. */
  meaning?: string
  channels?: readonly Channel[]
}>

export type BufferField = Readonly<{ name: string; type: ValueType }>
export type Buffer = Readonly<{
  kind: 'buffer'
  id: Id
  description?: string
  /** Layout of one element. It becomes the WGSL struct `struct`. */
  struct: string
  fields: readonly BufferField[]
  count: number | Input
  lifetime: Lifetime
  /** Optional allocation charged against the named execution sub-budget. */
  budget?: 'cache' | 'work'
  usage?: readonly ('vertex' | 'index' | 'indirect' | 'storage')[]
  meaning?: string
  channels?: readonly Channel[]
}>
export type Resource = Texture | Buffer

// ---------------------------------------------------------------- access

/** Makes a resource visible to a shader as the variable `as`.
 * Generated beside it, when it applies:
 * - `optional`: `const has_<as>: bool`. An absent resource binds an empty one.
 * - `previous`: `valid_<as>: bool`, false after a cut, a resize or on the first frame.
 * - `blend`: `<as>_next` and `mix_<as>: f32` for a texture that is rebuilt over time.
 * - every texture: `scale_<as>: f32`, the part of its width and height that holds content.
 *   It is below 1 while a `scale` lever renders less than was allocated. */
export type Read = Readonly<{
  resource: Id
  as: string
  /** The content after this stage. Default: after the last stage that has a writer. */
  stage?: string
  previous?: number
  mip?: number
  /** Copy and readback passes only: the one layer or slice they take. Shaders name layers
   * themselves. */
  layer?: number
  optional?: true
  blend?: true
  /** Depth textures only: bind for `textureSampleCompareLevel`. */
  compare?: true
}>

export type Blend = 'add' | 'over' | 'premultiplied' | 'multiply' | 'min' | 'max'

export type Write = Readonly<{
  resource: Id
  /** Field of the generated `Out` struct. Always vec4f, or vec4u for integer formats. */
  as: string
  /** Required when the texture declares stages. */
  stage?: string
  /** `modify` keeps what is there: a raster pass draws onto it, an image pass reads the
   * old texel through `Read` and writes a new version. Default `replace`. */
  mode?: 'replace' | 'modify'
  blend?: Blend
  /** The result does not depend on order among passes that also say so, because of a
   * depth test or additive blending. Without it two writers in a stage are an error. */
  commutes?: true
  /** Default 0. A copy pass whose read and write name no mip copies the whole chain. */
  mip?: number
  /** Default: all layers. A raster pass has to name one of a layered texture. */
  layer?: number
  /** What the target holds before the pass begins, unless earlier content is kept. Raster passes,
   * blends and writes that commute clear to 0 without it. Other compute and host passes clear
   * only with it, and find undefined content otherwise. Image and copy passes write every texel,
   * so for them it is what readers see while `when` switches the pass off. A `clear` that could
   * never act is an error. For a buffer it is one whole number that fills every 32-bit word. */
  clear?: Value
}>

/** Defaults: linear filtering, mips filtered like texels, clamped edges, no anisotropy. */
export type Sampler = Readonly<{
  filter?: 'nearest' | 'linear'
  mip?: 'nearest' | 'linear'
  address?: 'clamp' | 'repeat' | 'mirror'
  anisotropy?: number
  compare?: 'greater' | 'greater-equal' | 'less' | 'less-equal'
}>
export type Samplers = Readonly<Record<string, Sampler>>

// ---------------------------------------------------------------- shaders

export type Capability =
  | 'compute'
  | 'storageWrite'
  | 'indirect'
  | 'timestamps'
  | 'reversedDepth'
  | 'floatFilter'
  | 'floatBlend'
  | 'shaderF16'
  | 'subgroups'
  | 'multiDraw'

/** A reusable piece of WGSL together with everything it binds. Whoever uses it gets the
 * bindings as well, so a caller never needs to know where the data comes from. */
export type Module = Readonly<{
  kind: 'module'
  id: Id
  description: string
  /** Functions, structs and constants. No bindings and no entry points. */
  code: string
  uses?: readonly Id[]
  reads?: readonly Read[]
  uniforms?: Uniforms
  samplers?: Samplers
  needs?: readonly Capability[]
  /** Fills this slot instead of its fallback. */
  fills?: Id
  /** The CPU counterpart of this field, lowered from the same expression as the module. */
  field?: import('./field-record').FieldRecord
  fieldMeaning?: FieldMeaning
}>

/** A function that some module supplies and others call without knowing which one.
 * Environment fields are slots: `terrain.height`, `environment.wind`. */
export type Slot = Readonly<{
  kind: 'slot'
  fieldMeaning?: FieldMeaning
  id: Id
  description: string
  /** `fn terrain_height(p: vec2f) -> f32` */
  signature: string
  /** Used when nothing fills the slot. A body without braces: `return 0.0;` */
  fallback: string
  /** Modules with the types of the signature and whatever the fallback calls or reads. */
  uses?: readonly Id[]
  /** Documentation of the result and of the arguments. Nothing converts or compares them. */
  unit?: string
  space?: 'world' | 'world-xz' | 'view' | 'screen' | 'none'
}>

export type Program = Readonly<{
  /** Module or slot ids. */
  uses?: readonly Id[]
  /** WGSL that belongs to this pass only. */
  code: string
}>

// ---------------------------------------------------------------- when to run

export type Update =
  | Readonly<{ kind: 'everyFrame' }>
  /** Completes `hertz` times per second of view time. */
  | Readonly<{ kind: 'frequency'; hertz: number }>
  /** Runs when one of these inputs differs from the last completed run. */
  | Readonly<{ kind: 'onChange'; inputs: readonly Id[] }>
  /** Runs when a pass that will run this frame reads the result and it is stale. */
  | Readonly<{ kind: 'onDemand' }>
  | Readonly<{ kind: 'once' }>
/** Passes with the same cycle form one unit of work: they share an update policy, read
 * inputs captured when the cycle began, and publish together when the last part is done. */
export type Cycle = Readonly<{
  kind: 'cycle'
  id: Id
  update: Update
  /** Split the work over this many frames. Consumers keep the last complete result. */
  parts?: number
  /** Consumers may blend from the previous complete result to the newest one. */
  interpolate?: true
}>

// ---------------------------------------------------------------- passes

export type { Evaluation, SurfaceGraph } from './execution-record'
type PassBase = Readonly<{
  evaluation?: import('./execution-record').Evaluation
  kind: 'pass'
  id: Id
  description?: string
  reads?: readonly Read[]
  writes?: readonly Write[]
  uniforms?: Uniforms
  samplers?: Samplers
  cycle?: Id
  /** Has an effect besides its writes and must not be removed when nothing reads them. */
  effect?: true
  needs?: readonly Capability[]
  /** Skipped for the frame while this input is 0. Whoever reads its targets then finds the
   * `clear` of its writes, or 0. Only persistent and external content stays as it was. */
  when?: Input
}>

/** One evaluation per texel. The program defines `fn kernel(id: vec3u) -> Out`; `id.z` is
 * the slice or layer. The backend runs it as compute or as a full-screen draw. It must
 * not use derivatives or `textureSample`. */
export type ImagePass = PassBase & Readonly<{ type: 'image'; program: Program }>

/** A free-form WebGPU-style compute shader with a `@compute` entry point `main`. */
export type ComputePass = PassBase &
  Readonly<{
    type: 'compute'
    program: Program
    /** Storage buffers and textures the shader may change, by `Write.as`. */
    workgroups:
      | readonly [number | Input, number | Input, number | Input]
      | Readonly<{ indirect: Id; offset?: number }>
      /** One invocation per texel of this texture. */
      | Readonly<{ cover: Id; size: readonly [number, number, number] }>
  }>

export type VertexBuffer = Readonly<{
  buffer: Id
  step?: 'vertex' | 'instance'
  /** Field names of the buffer, by `@location`. */
  attributes: readonly Readonly<{ location: number; field: string }>[]
}>
export type Draw =
  | Readonly<{ kind: 'fullscreen' }>
  | Readonly<{ kind: 'vertices'; count: number | Input; instances?: number | Input }>
  | Readonly<{
      kind: 'indexed'
      count: number | Input
      first?: number | Input
      instances?: number | Input
    }>
  /** Draws `count` records of five u32 (index count, instance count, first index, 0, 0).
   * `draw.index` in the shader is the record number. WebGL 2 uses the host's copy, so
   * there the records must come from a host pass. */
  | Readonly<{ kind: 'indirect'; args: Id; first?: number | Input; count: number | Input }>
  | Readonly<{ kind: 'indirectVertices'; args: Id; count: number | Input }>

export type RasterPass = PassBase &
  Readonly<{
    type: 'raster'
    /** Defines `@vertex fn vertex(...)` and, unless depth only, `@fragment fn fragment(...) -> Out`. */
    program: Program
    /** One pipeline per surface material that belongs to the set. The program calls the slot
     * `material.surface`; `first` and `count` of an indirect draw become per material inputs
     * `<set>.<material>.first` and `<set>.<material>.count`. */
    materials?: Id
    vertices?: readonly VertexBuffer[]
    indices?: Id
    draw: Draw
    depth?: Readonly<{
      resource: Id
      stage?: string
      layer?: number
      /** Default true. */
      write?: boolean
      /** Depth is reversed everywhere: near is 1, far is 0. Default `greater-equal`. */
      compare?: 'greater' | 'greater-equal' | 'less' | 'less-equal' | 'equal' | 'always'
      /** Default: clear in the first pass of the first stage, load afterwards. */
      clear?: number
      bias?: Readonly<{ constant: number; slope: number }>
    }>
    cull?: 'back' | 'front' | 'none'
    /** The rectangle x, y, width, height of the targets that the draw covers, in texels from the
     * top left. Nothing outside is drawn. A clear still covers the whole target. */
    viewport?: readonly [number, number, number, number] | Input
    topology?: 'triangles' | 'triangle-strip' | 'lines' | 'points'
  }>

/** Runs a named host operation on the CPU. It may write only the resources it declares, and finds
 * the values of its uniforms in `HostContext.running`. */
export type HostPass = PassBase & Readonly<{ type: 'host'; operation: Id }>
/** Copies all mips and layers, or only those that its one read and one write name. When just one
 * side names a mip, the other side uses mip 0. */
export type CopyPass = PassBase & Readonly<{ type: 'copy'; from: Id; to: Id }>
/** Delivers a resource to the host some frames later, under the name `to`. Of a texture it
 * delivers one mip, by default 0, and one layer, which a layered texture has to name. */
export type ReadbackPass = PassBase & Readonly<{ type: 'readback'; from: Id; to: Id }>
/** Shows a texture on the surface of the view. */
export type PresentPass = PassBase & Readonly<{ type: 'present'; from: Id }>
export type Pass =
  ImagePass | ComputePass | RasterPass | HostPass | CopyPass | ReadbackPass | PresentPass

// ---------------------------------------------------------------- features

/** Records which value a feature was built with. The passes already contain what followed from
 * it, so changing the record changes nothing: call the definition or `withParameters` instead. */
export type Parameter = Readonly<{
  type: 'number' | 'integer' | 'boolean' | 'choice' | 'color' | 'vector' | 'text'
  description: string
  minimum?: number
  maximum?: number
  choices?: readonly (string | number)[]
  unit?: string
  value: number | string | boolean | readonly number[]
}>

/** A way to look at intermediate results. It becomes passes only while it is selected. */
export type DebugView = Readonly<{
  id: Id
  description: string
  resource: Id
  stage?: string
  mip?: number
  layer?: number
  /** WGSL expression over `value: vec4f` and `uv: vec2f`, the place on the screen from the top
   * left. It returns vec3f in display space. */
  show: string
  /** Modules that the expression calls. */
  uses?: readonly Id[]
}>

/** A knob that changes cost while running and never needs a new plan. */
export type Lever = Readonly<{
  id: Id
  description: string
  /** `scale` changes how much of its allocated textures the feature renders. */
  controls:
    | Readonly<{ kind: 'uniform'; pass: Id; name: string }>
    | Readonly<{ kind: 'scale'; resources: readonly Id[] }>
    | Readonly<{ kind: 'rate'; cycle: Id }>
  /** Values from cheapest to best. */
  levels: readonly number[]
  initial: number
}>

export type Implementation = Readonly<{
  id: string
  /** Equivalent execution routes exposed by one feature. */
  route?: 'tiles' | 'direct' | 'cache' | 'hardware'
  needs?: readonly Capability[]
  resources?: readonly Resource[]
  passes?: readonly Pass[]
  modules?: readonly Module[]
  slots?: readonly Slot[]
  cycles?: readonly Cycle[]
  views?: readonly DebugView[]
  levers?: readonly Lever[]
}>

export type Feature = Readonly<{
  kind: 'feature'
  id: Id
  version: number
  category: string
  description: string
  parameters: Readonly<Record<string, Parameter>>
  /** Explicitly common requirements. Missing on older expanded data. */
  commonNeeds?: readonly Capability[]
  /** In order of preference. The first one whose needs are met is used. */
  implementations: readonly Implementation[]
  /** How `extend` derived this feature. It never changes the plan. */
  edits?: readonly Edit[]
}>

/** One step of a composition, kept so that every part can name where it came from. */
export type Edit = Readonly<{ action: 'add' | 'override' | 'remove'; id: Id; from: string }>

/** A surface shader: a module that fills `material.surface`, and the raster sets it joins. */
export type Material = Readonly<{
  graph?: import('./execution-record').SurfaceGraph
  kind: 'material'
  id: Id
  description?: string
  sets: readonly Id[]
  modules: readonly Module[]
  /** Module that fills `material.surface`. */
  surface: Id
  doubleSided?: boolean
}>

/** Runs these passes one after another. Passes that the plan leaves out are skipped over. */
export type Order = Readonly<{ kind: 'order'; passes: readonly Id[] }>

export type Document = Readonly<{
  kind: 'rendering'
  version: 1
  id: Id
  features: readonly Feature[]
  materials: readonly Material[]
  /** Orders between passes that share no resource stage which could order them, for example of two
   * features that know nothing of each other. */
  orders?: readonly Order[]
  /** Where each feature and material came from. It never changes the plan. */
  edits?: readonly Edit[]
}>

// ---------------------------------------------------------------- plan

export type Capabilities = Readonly<{
  /** Name of the backend, for reports only. Never branch on it. */
  backend: string
  supports: readonly Capability[]
  limits: Readonly<{
    textureSize: number
    textureSize3d: number
    textureLayers: number
    /** Without the capability `compute` a buffer is read as a texture and counts as one. */
    sampledTextures: number
    samplers: number
    storageBuffers: number
    storageTextures: number
    uniformBytes: number
    storageBytes: number
    colorAttachments: number
    colorBytes: number
  }>
  formats: Readonly<
    Partial<
      Record<Format, Readonly<{ render: boolean; blend: boolean; filter: boolean; store: boolean }>>
    >
  >
}>

/** One content of a resource. Every write makes a new one, so an edge always names data. */
export type Version = Readonly<{ resource: Id; version: number }>

export type PlannedPass = Readonly<{
  pass: Pass
  feature: Id
  /** `compute` or `fragment` for an image pass, otherwise the pass type. */
  method: 'compute' | 'fragment' | 'raster' | 'host' | 'copy' | 'readback' | 'present'
  /** Passes that must finish first, by id. */
  after: readonly Id[]
  /** Parallel to the reads of the pass followed by those of its modules. A copy, readback
   * or present pass has one read, its `from`. Version 0 is the content from before the
   * frame, and version -n is the result n completions ago. */
  reads: readonly Readonly<{ read: Read; from: Version | null }>[]
  writes: readonly Readonly<{ write: Write; to: Version; load: 'clear' | 'load' | 'discard' }>[]
  /** The depth attachment of a raster pass. `to` is null when it only tests. */
  depth?: Readonly<{
    from: Version | null
    to: Version | null
    load: 'clear' | 'load'
    /** Value of a clear. Passes in one stage share it, so it may come from another pass. */
    clear: number
  }>
  /** Vertex, index and indirect buffers. The pass uses them without a binding. */
  sources?: readonly Version[]
  /** Material id for each program, or one entry with null. */
  programs: readonly Readonly<{ material: Id | null; key: string }>[]
}>

export type PlannedResource = Readonly<{
  resource: Resource
  feature: Id
  writers: readonly Id[]
  readers: readonly Id[]
  /** Index of the first and last planned pass that touches it. */
  first: number
  last: number
  /** Resources with the same slot share storage. Null when it has its own. */
  slot: string | null
  /** Copies kept for history, blending and work in progress. */
  copies: number
}>

export type ExecutionPolicy = Readonly<{
  resolution: 'native'
  trace: 'off' | 'counters' | 'detail'
  limits?: Readonly<{ totalBytes: number; cacheBytes: number; workBytes: number }>
}> &
  (
    | Readonly<{ mode: 'reference' | 'auto'; force?: never }>
    | Readonly<{
        mode: 'forced'
        force: Readonly<{ work: Id; route: 'direct' | 'compute' | 'hardware' | 'tiles' }>
      }>
  )
export type WorkOp = Readonly<{
  evaluation?: import('./execution-record').Evaluation
  key: Id
  feature: Id
  implementation: Id
  pass: Id
  output: Id
  method: PlannedPass['method']
  path: readonly (number | string)[]
  needs: readonly Id[]
}>
export type WorkPlan = Readonly<{ hash: string; policy: ExecutionPolicy; ops: readonly WorkOp[] }>
export type Plan = Readonly<{
  far?: import('../far/types').FarPlan
  work?: WorkPlan
  document: Document
  capabilities: Capabilities
  hash: string
  passes: readonly PlannedPass[]
  resources: readonly PlannedResource[]
  cycles: readonly Cycle[]
  levers: readonly Lever[]
  views: readonly DebugView[]
  modules: readonly Module[]
  slots: readonly Slot[]
  selected: readonly Readonly<{
    feature: Id
    implementation: string
    rejected: readonly Readonly<{ implementation: string; missing: readonly string[] }>[]
  }>[]
  culled: readonly Readonly<{ pass: Id; feature: Id; reason: 'unused' | 'capability' }>[]
  notes: readonly string[]
}>
