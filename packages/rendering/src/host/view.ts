import { compilePlan, createSchedule, scheduleFrame } from '../compile'
import { frameDemand, schedulePhase, type FrameSelection } from '../compile/schedule'
import { factsOf, modulesOf, type PlanFacts } from '../compile/facts'
import type {
  ExternalSizes,
  PassStep,
  ScheduledFrame,
  ScheduleState,
  CycleDecision,
  FrameRequest,
} from '../compile/types'
import type { Device, DeviceBuffer, DeviceTexture, FrameTiming, Pixels } from '../device/types'
import { EngineFault } from '../engine'
import type { Document, Id, Texture } from '../ir/types'
import { cameraValues, type CameraFrame } from '../scene/camera'
import type { ViewCamera as Camera, RenderWorld } from '../scene/types'
import { fault } from '../ir/fault'
import { prepareDelta, usedSurfaces } from '../scene/changes'
import { validateCamera, validateWorld } from '../scene/validate'
import { packUniforms, viewLayout } from '../shader/layout'
import { createFrameContext, type ContextSource, type ModuleStates, type ShadowFrame } from './context'
import { blameView, debugDocument, findDebugView } from './debug'
import { runStep, type DrawCount } from './execute'
import type { HostModules } from './inputs'
import type { PipelineCache } from './pipelines'
import type { Placeholders } from './placeholders'
import { preparePlan, type ReadyPlan } from './program'
import { report } from './report'
import { planRooms, type Room } from './rooms'
import { createSceneProbe } from './scene'
import {
  sharedKeys,
  type Capture,
  type CycleViews,
  type Member,
  type SharedKeys,
  type SharedStates,
} from './shared'
import { storageBytes, type Storage, type StoragePool } from './storage'
import type {
  DisplayIdentity,
  FrameInput,
  HostModule,
  RenderView,
  ViewOptions,
  ViewReport,
} from './types'
import type { Uploads } from './uploads'
import { captureShadow, type ShadowSnapshot } from './shadow-snapshot'
import type { Candidate, Retention, Ticket } from './deformation-retention'

/** Everything that lives and dies with one device. */
export type Core = Readonly<{
  retention?: Retention
  device: Device
  generation: number
  pool: StoragePool
  pipelines: PipelineCache
  uploads: Uploads
  placeholders: Placeholders
  shared: SharedStates
}>
/** A world that views show, with the state that host modules keep about it. */
export type WorldEntry = { world: RenderWorld; states: ModuleStates; readonly views: Set<object> }
/** What a view asks of the renderer that made it. */
export type ViewHost = Readonly<{
  execution?: import('../ir/types').ExecutionPolicy
  modules: HostModules
  uploadBudget: number
  core(): Core
  /** Null while a new device is being made. Throws when there will not be one. */
  ready(): Core | null
  /** Resolves when a device is there again. */
  recovered(): Promise<void>
  lost(core: Core, reason: string): void
  /** Joins the views of a world. A world that is known already keeps its current content. */
  enterWorld(world: RenderWorld, view: object): WorldEntry
  leaveWorld(id: string, view: object): void
  /** Starts a device frame. The renderer uses the number to match GPU times with views. */
  nextFrame(view: View, frame: number): number
  collectTimings(): void
  closed(view: View): void
}>
export type View = RenderView &
  Readonly<{
    stage(input: FrameInput, display?: DisplayIdentity): StagedView
    /** Compiles the first plan. */
    build(): Promise<void>
    /** Compiles everything again for a new device. When that fails, `render` says why. */
    revive(): void
    forget(): void
    measured(timing: NonNullable<ViewReport['timing']>): void
  }>

/** Pins all inputs at the start of a group, before any view can submit commands. */
export type StagedView = Readonly<{
  candidate?: Candidate
  core: Core
  id: string
  budget?: number
  /** Keys and compatibility data of shareable cycles, ordered by the compiled graph. */
  shared: ReadonlyMap<Id, { key: string; signature: unknown }>
  demand: ReadonlySet<Id>
  held: ReadonlySet<Id>
  current(accepted?: boolean): boolean
  prefill?(sequence: number): void
  pinShared(): () => boolean
  submit(
    selection: FrameSelection,
    budget?: number,
    onSubmitted?: (receipt: SubmissionReceipt) => void,
    ticket?: Ticket,
  ): readonly CycleDecision[]
}>

const owners = new WeakMap<SubmissionReceipt, WeakRef<RenderView>>()

/** Check an accepted receipt without retaining its view after disposal or trusting a reusable name. */
export function acceptedBy(receipt: SubmissionReceipt, view: RenderView): boolean {
  return owners.get(receipt)?.deref() === view
}

/** Device-local submission and the exact plan steps that ran in this part of the group. */
export type SubmissionReceipt = Readonly<{
  /** Original presentation request. Separate requests may have the same time and delta. */
  sequence: number
  time: number
  delta: number
  cut: boolean
  owner: string | null
  /** The same owner under the display group timing API. */
  view: string | null
  deviceGeneration: number
  submission: number
  frame: number | null
  planHash: string
  passes: readonly number[]
  /** A shared submission has no view.inspect() of its own. Only its actual work is charged. */
  sharedWork?: Readonly<Pick<ViewReport, 'passes' | 'metrics'>>
  size: readonly [number, number]
  scale: readonly [number, number]
}>

type Settings = Readonly<{
  document: Document
  show: Id | null
  world: RenderWorld
  camera: Camera
  size: readonly [number, number]
  scale: readonly [number, number]
  jitter: boolean | undefined
  retain: boolean
  place: ViewOptions['place']
  cycleBudget: number | undefined
  cycleOrder: ViewOptions['cycleOrder']
  progress: ViewOptions['progress']
}>
type Change = Partial<Settings>
/** A plan at work: its storage, and what it remembers between frames. */
type Instance = Member & {
  readonly core: Core
  readonly ready: ReadyPlan
  readonly facts: PlanFacts
  readonly keys: SharedKeys
  readonly rooms: readonly Room[]
  readonly roomOf: ReadonlyMap<Id, string>
  readonly world: string
  readonly retain: boolean
  /** External textures whose size a host module knows. */
  readonly sized: readonly Id[]
  schedule: ScheduleState
  cycles: Map<Id, CycleViews>
  /** Generations of the storage at the end of the last frame. */
  generations: Map<Id, number>
}
/** What the last frame did, for reports and captures. */
export type FrameRecord = Readonly<{
  submission: number
  deviceGeneration: number
  time: number
  frame: number
  scheduled: ScheduledFrame
  cpu: ReadonlyMap<Id, number>
  metrics: Readonly<Record<string, number>>
}>

const reasonOf = (error: unknown) =>
  error instanceof EngineFault
    ? String(error.data.context?.reason ?? error.data.message)
    : (error as Error).message
const codeOf = (error: unknown) => (error instanceof EngineFault ? error.data.code : null)

// Views count their own frames, but the results of shared cycles carry the number of whichever
// view made them, so the numbers that the scheduler sees must not repeat.
const frameSpan = 2 ** 40
let views = 0

function checkSizes(size: readonly number[], scale: readonly number[], limit: number) {
  if (size.length !== 2 || !size.every((edge) => Number.isInteger(edge) && edge > 0 && edge <= limit))
    throw fault('viewSize', ['size'], `The size of a view is two whole numbers from 1 to ${limit}.`, {
      size: size.map(String),
    })
  if (scale.length !== 2 || !scale.every((part) => Number.isFinite(part) && part > 0))
    throw fault('viewScale', ['scale'], 'The render scale is a ratio of two positive numbers.', {
      scale: scale.map(String),
    })
}
const renderSizeOf = ({
  size,
  scale: [numerator, denominator],
}: Settings): readonly [number, number] => [
  Math.max(1, Math.ceil((size[0] * numerator) / denominator)),
  Math.max(1, Math.ceil((size[1] * numerator) / denominator)),
]

function frequencyReads(facts: PlanFacts, frame: ScheduledFrame) {
  return frame.steps.flatMap((step) => {
    if (step.kind !== 'pass') return []
    const reader = facts.passes[step.index]
    return step.reads.flatMap((sample, index) => {
      const input = reader.reads[index]
      const producer = input?.resource.cycle
      if (
        !sample ||
        !input ||
        input.read.previous !== undefined ||
        producer?.cycle.update.kind !== 'frequency' ||
        reader.cycle === producer
      )
        return []
      return [
        {
          ...sample,
          pass: step.pass,
          reader: reader.cycle?.cycle.id ?? null,
          producer: producer.cycle.id,
          revision: frame.state.resources[sample.resource].revision,
        },
      ]
    })
  })
}

function checkPlace({ size, place, cycleBudget, cycleOrder }: Settings, limit: number) {
  if (cycleOrder !== undefined && cycleOrder !== 'dependency' && cycleOrder !== 'paced')
    throw fault('cycleOrder', ['cycleOrder'], 'Cycle order must be paced or dependency.')
  if (cycleBudget !== undefined && !(Number.isInteger(cycleBudget) && cycleBudget >= 0))
    throw fault('cycleBudget', ['cycleBudget'], 'A cycle budget is a whole number of parts.', {
      cycleBudget: String(cycleBudget),
    })
  if (!place) return
  const { x, y, canvas } = place
  checkSizes(canvas, [1, 1], limit)
  if (
    ![x, y].every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    x + size[0] > canvas[0] ||
    y + size[1] > canvas[1]
  )
    throw fault('viewPlace', ['place'], 'The view does not fit into the canvas at this place.', {
      place: [String(x), String(y)],
      size: [...size],
      canvas: [...canvas],
    })
}

/** Every surface that is drawn needs a shader that the document supplies. */
function checkMaterials(ready: ReadyPlan, world: RenderWorld) {
  if (world.virtualGeometry) {
    const required = world.virtualGeometry.raster
      ? 'geometry.virtual.resolve'
      : 'geometry.virtual.traverse'
    // A debug view of e.g. the depth pyramid can legitimately prune the final
    // material pass. Only accept unused passes of the selected implementation.
    if (
      !ready.plan.passes.some((row) => row.pass.id === required) &&
      !ready.plan.culled.some((row) => row.pass === required && row.reason === 'unused')
    ) {
      throw fault(
        'virtualGeometry',
        ['world', 'virtualGeometry'],
        'GPU candidates require matching compute geometry passes. Resolve with path cpu for a non-compute device.',
      )
    }
  }
  if (world.deformations?.instances.length) {
    if (!ready.resources.has('scene.deformations'))
      throw fault('deformation', ['world', 'deformations'], 'This world requires characterGeometry().')
    const animated = new Set(world.deformations.instances.map((row) => row.instance))
    const surfaces = new Set(world.instances.filter((i) => animated.has(i.id)).map((i) => i.surface))
    const programs = new Set(world.surfaces.filter((s) => surfaces.has(s.id)).map((s) => s.program))
    if (
      ready.plan.modules.some((m) => m.fills === 'material.offset') ||
      ready.plan.document.materials.some(
        (m) => programs.has(m.id) && m.modules.some((item) => item.fills === 'material.offset'),
      )
    )
      throw fault(
        'deformation',
        ['world', 'deformations'],
        'Bake material displacement once into the checked CPU sample.',
      )
  }
  if (!ready.plan.passes.some(({ pass }) => pass.type === 'raster' && pass.materials)) return
  const known = new Set(ready.plan.document.materials.map((item) => item.id))
  const used = usedSurfaces(world.instances)
  world.surfaces.forEach(({ id, program }, i) => {
    if (used.has(id) && !known.has(program))
      throw fault(
        'unknownMaterial',
        ['world', 'surfaces', i, 'program'],
        `Surface ${id} uses the material ${program}, which the document does not have.`,
        { surface: id, program, known: [...known] },
      )
  })
}

/** Creates a view that has no plan yet. `build` compiles the first one. */
export function createView(options: ViewOptions, host: ViewHost): View {
  const { id, onReadback } = options
  const identity = {}
  const base = ++views * frameSpan
  let settings: Settings = {
    document: options.document,
    show: null,
    world: options.world,
    camera: options.camera,
    size: options.size,
    scale: options.scale ?? [1, 1],
    jitter: options.jitter,
    retain: options.retain ?? false,
    place: options.place,
    cycleBudget: options.cycleBudget,
    cycleOrder: options.cycleOrder,
    progress: options.progress,
  }
  check(settings)
  let entry = host.enterWorld(settings.world, identity)
  let instance: Instance | null = null
  /** Changes that wait for a document to compile. */
  let pending: Change | null = null
  let building: Promise<void> = Promise.resolve()
  let serial = 0
  let disposed = false
  let frame = 0
  let plans = 0
  let submitted = 0
  let warnings: string[] = []
  let configuration = 0
  let installed = false
  let camera: CameraFrame | null = null
  let frozen: ShadowSnapshot | undefined
  const isShadowMap = (room: Room) =>
    room.ids.some((id) => id === 'shadow.atlas' || id === 'shadow.still' || id === 'shadow.cascades')
  let shown = ''
  let shownWorld: string | null = null
  let last: FrameRecord | null = null
  let timing: FrameTiming | null = null
  /** Reported by the next frame. */
  let failure: unknown = null
  /** Why there is no plan for the current device. */
  let stuck: unknown = null
  let checked: RenderWorld | null = null
  let states: ModuleStates = new Map<HostModule, unknown>()
  const readbacks = new Map<Id, Readonly<{ frame: number; pixels: Pixels }>>()
  const levers = new Map<Id, number>()

  function check(wanted: Settings) {
    const limit = host.core().device.capabilities.limits.textureSize
    validateWorld(wanted.world)
    for (const key of Object.keys(wanted.world.environment)) {
      const owner = host.modules.owner(key)
      if (owner)
        throw fault(
          'inputConflict',
          ['world', 'environment', key],
          `The host module ${owner.id} supplies ${key} itself, so a value in the environment would have no effect.`,
          { input: key, module: owner.id },
        )
    }
    validateCamera(wanted.camera)
    if (wanted.camera.projection === 'orthographic') {
      // These features still derive distance or solid angle from a pinhole lens.
      const unsupported = wanted.document.features.find(
        ({ id, parameters }) =>
          (id === 'geometry' && Number(parameters.impostorPixels?.value) > 0) ||
          /^(shadow|terrain|cloud|water|atmosphere|depthOfField|lensEffects|lighting\.(clusters|occlusion|environment)|resolve\.temporal)(\.|$)/.test(
            id,
          ),
      )
      if (unsupported)
        throw fault(
          'projection',
          ['camera', 'projection'],
          'The feature requires a perspective camera.',
          { feature: unsupported.id },
        )
    }
    checkSizes(wanted.size, wanted.scale, limit)
    if (
      (host.execution?.resolution === 'native' ||
        wanted.document.features.some((f) => f.id === 'far.frame')) &&
      wanted.scale[0] !== wanted.scale[1]
    )
      throw fault('nativeSize', ['scale'], 'Native rendering requires a 1:1 scale.')
    checkPlace(wanted, limit)
  }
  function assertOpen() {
    if (disposed) throw fault('disposed', ['views', id], `The view ${id} was disposed.`, { view: id })
  }
  function current(): Instance {
    assertOpen()
    if (!instance)
      throw fault('notReady', ['views', id], `The view ${id} has no plan yet.`, { view: id })
    return instance
  }

  // ------------------------------------------------------------------ plans

  async function prepare(core: Core, document: Document, show: Id | null): Promise<ReadyPlan> {
    const { progress } = settings
    const make = (wanted: Document) =>
      preparePlan(wanted, core.device, core.pipelines, host.modules, progress, host.execution)
    if (show === null) return make(document)
    const plan = compilePlan(document, core.device.capabilities, host.execution)
    const view = findDebugView(plan.views, show)
    // The planner offers only views of textures.
    const resource = factsOf(plan).declared.get(view.resource) as Texture
    const wanted = debugDocument(document, view, resource)
    try {
      return await make(wanted)
    } catch (error) {
      throw blameView(error, plan, view)
    }
  }

  let probe = createSceneProbe()
  /** A rejected probe must never have seen the live module states of either scope. */
  function askInputs(ready: ReadyPlan, next: Settings, core: Core, home: WorldEntry) {
    const world = installed && next.world === settings.world ? home.world : next.world
    probe(world, ready.plan, (values) =>
      contextFor(ready, next, core, {
        world,
        probe: values,
        states: { view: new Map(), world: new Map() },
        time: 0,
        delta: 0,
        historyValid: false,
        storage: () => null,
        measure: () => {},
      }).inputs(ready.inputs),
    )
  }
  const contextFor = (
    { plan, resources }: ReadyPlan,
    { camera, size, ...rest }: Settings,
    { device, uploads }: Core,
    now: Pick<
      ContextSource,
      | 'world'
      | 'display'
      | 'probe'
      | 'states'
      | 'time'
      | 'delta'
      | 'historyValid'
      | 'shadow'
      | 'storage'
      | 'measure'
      | 'afterSubmit'
      | 'capture'
    >,
  ) =>
    createFrameContext({
      ...now,
      device,
      plan,
      modules: host.modules,
      camera,
      frame,
      renderSize: renderSizeOf({ ...rest, camera, size }),
      outputSize: size,
      resources,
      declared: factsOf(plan).declared,
      uploads,
      readback: (to) => readbacks.get(to) ?? null,
    })

  /** Builds a plan for the pending changes and puts it to work. Only the newest one counts. */
  async function build(): Promise<void> {
    const turn = ++serial
    for (;;) {
      if (!host.ready()) await host.recovered()
      if (disposed) return
      if (turn !== serial) return building
      const core = host.core()
      const wanted = { ...settings, ...pending }
      let ready: ReadyPlan
      try {
        ready = await prepare(core, wanted.document, wanted.show)
      } catch (error) {
        if (turn !== serial) return building
        // The device may be gone, which says nothing about the document.
        if (host.ready() !== core) continue
        pending = null
        throw error
      }
      if (disposed || turn !== serial) {
        ready.release()
        return disposed ? undefined : building
      }
      if (host.ready() !== core) continue
      const next: Settings = { ...settings, ...pending }
      pending = null
      try {
        install(ready, next, core)
      } catch (error) {
        ready.release()
        throw error
      }
      return
    }
  }
  const start = () => (building = build())

  /** Replaces the plan and the settings at once, or throws and changes nothing. */
  function install(ready: ReadyPlan, next: Settings, core: Core) {
    const moves = next.world.id !== entry.world.id
    const home = moves ? host.enterWorld(next.world, identity) : entry
    try {
      replace(ready, next, core, home)
    } catch (error) {
      if (moves) host.leaveWorld(next.world.id, identity)
      throw error
    }
  }
  function replace(ready: ReadyPlan, next: Settings, core: Core, home: WorldEntry) {
    checkMaterials(ready, installed && next.world === settings.world ? home.world : next.world)
    askInputs(ready, next, core, home)
    const old = instance
    const facts = factsOf(ready.plan)
    const keys = sharedKeys(facts, next.world.id)
    const rooms = planRooms(ready, facts, keys, String(base), next.retain)
    const sameWorld = old?.world === next.world.id && old.core === core
    const made: Instance = {
      view: identity,
      core,
      ready,
      facts,
      keys,
      rooms,
      roomOf: new Map(rooms.flatMap((room) => room.ids.map((item) => [item, room.key] as const))),
      world: next.world.id,
      retain: next.retain,
      sized: [...facts.declared.values()].flatMap(({ id: item, kind, lifetime }) =>
        kind === 'texture' && lifetime.kind === 'external' && host.modules.size(item) ? [item] : [],
      ),
      schedule: createSchedule(ready.plan, old?.core === core ? old.schedule : undefined),
      cycles: new Map(sameWorld ? old.cycles : []),
      generations: new Map(old?.core === core ? old.generations : []),
    }
    core.shared.join(made, facts, keys)
    for (const room of rooms) core.pool.claim(room.key, made)
    instance = made
    stuck = null
    if (old) retire(old, old.ready !== ready)
    else if (!installed) home.world = next.world
    installed = true
    enter(next, home)
    const known = new Set(ready.plan.levers.map((lever) => lever.id))
    for (const lever of levers.keys()) if (!known.has(lever)) levers.delete(lever)
  }
  function retire(old: Instance, withPlan: boolean) {
    old.core.shared.leave(old)
    for (const room of old.rooms) old.core.pool.release(room.key, old)
    if (withPlan) old.ready.release()
  }
  function enter(next: Settings, home: WorldEntry) {
    configuration++
    if (home !== entry) {
      const left = entry.world.id
      entry = home
      entry.world = next.world
      host.leaveWorld(left, identity)
    } else if (next.world !== settings.world) entry.world = next.world
    settings = next
  }

  /** Makes a change that needs no compilation. */
  function apply(change: Change) {
    const next: Settings = { ...settings, ...change }
    const { ready, core } = current()
    if (next.world.id !== instance!.world || next.retain !== instance!.retain) install(ready, next, core)
    else {
      if (change.world) {
        checkMaterials(ready, next.world)
        askInputs(ready, next, core, entry)
      }
      enter(next, entry)
    }
  }
  async function update(change: import('./types').ViewChange): Promise<void> {
    assertOpen()
    const { scale, retain, sceneUpdate, ...rest } = change
    if (sceneUpdate) {
      if (rest.world || pending || change.document)
        throw fault(
          'sceneConflict',
          ['sceneUpdate'],
          'Install the scene after any pending document change.',
        )
      Object.assign(rest, { world: prepareDelta(entry.world, sceneUpdate) })
    }
    const wanted: Change = Object.fromEntries(
      Object.entries({ ...rest, scale, retain }).filter(([, value]) => value !== undefined),
    )
    // These go back to their default when they are given as undefined.
    for (const key of ['jitter', 'place', 'cycleBudget', 'cycleOrder', 'progress'] as const)
      if (key in change) Object.assign(wanted, { [key]: change[key] })
    check({ ...settings, ...wanted })
    if (wanted.document) {
      pending = { ...pending, ...wanted }
      return start()
    }
    // A later change wins over the same change that still waits.
    if (pending)
      pending = Object.fromEntries(Object.entries(pending).filter(([key]) => !(key in wanted))) as Change
    if (instance) apply(wanted)
    else {
      pending = { ...pending, ...wanted }
      return building
    }
  }

  // ------------------------------------------------------------------ frames

  function render(input: FrameInput) {
    assertOpen()
    if (failure !== null) {
      const error = failure
      failure = null
      throw error
    }
    const core = host.ready()
    // Until a new device is ready the canvas keeps its last picture, if it kept any.
    if (!core) return
    if (instance?.core !== core) {
      if (stuck !== null) throw stuck
      return
    }
    // Reject missing identity before entering the recovery block that drops live storage.
    if (instance.ready.plan.far)
      throw fault(
        'farReceipt',
        ['display', id],
        'A far view requires a prepared display group and session.',
      )
    try {
      const prepared = prepareFrame(instance, input)
      const ticket = core.retention?.reserve([prepared.candidate])
      try {
        prepared.execute(undefined, undefined, undefined, ticket)
      } finally {
        ticket?.close()
      }
    } catch (error) {
      if (codeOf(error) === 'render.deviceLost') {
        host.lost(core, reasonOf(error))
        // Throws when nobody can make a new device.
        host.ready()
        return
      }
      // A retention refusal occurs before the encoder or any frame writes.
      if (codeOf(error) === 'animation.capacity') throw error
      // Some of the work may be done and some not. The next frame starts from nothing.
      const keep =
        codeOf(error) === 'render.frameDropped' && entry.world.deformations
          ? new Set(instance.rooms.filter(isShadowMap).map((room) => room.key))
          : undefined
      core.pool.drop(instance, keep)
      // A known rejection never replaces the accepted projection for deformation history.
      if (codeOf(error) !== 'render.frameDropped' || !entry.world.deformations) camera = null
      throw error
    }
  }

  function prepareFrame(at: Instance, input: FrameInput, capture = false, display?: DisplayIdentity) {
    const began = performance.now()
    const { core, ready, facts, keys } = at
    const { device, pool, uploads } = core
    const { plan } = ready
    if (checked !== entry.world) checkMaterials(ready, entry.world)
    checked = entry.world
    host.collectTimings()

    const renderSize = renderSizeOf(settings)
    const outputSize = settings.size
    const surface = outputSize.join()
    // Another world has nothing in common with the last picture. A new render size does not break the
    // movement of anything: only content of that size is lost, and its readers learn that one by one.
    const switched =
      camera !== null && !!camera.orthographic !== (settings.camera.projection === 'orthographic')
    const cut = switched || input.cut === true || (shownWorld !== null && shownWorld !== entry.world.id)
    const reset = cut || surface !== shown
    const metrics = new Map<string, number>()
    const measure = (name: string, value: number) => metrics.set(name, (metrics.get(name) ?? 0) + value)
    const storageOf = (item: Id) => pool.get(at.roomOf.get(item) ?? '')
    const version = configuration
    const world = entry.world
    const beforeFrame = frame
    const current = (accepted = false) =>
      !disposed &&
      at === instance &&
      version === configuration &&
      entry.world === world &&
      frame === beforeFrame + Number(accepted) &&
      host.ready() === core
    let notifications: ((ran?: (pass: Id) => boolean) => void)[] = []
    const shadow: ShadowFrame | undefined = world.deformations || frozen ? {} : undefined
    const context = contextFor(ready, settings, core, {
      display,
      shadow,
      capture,
      afterSubmit: (notify) => notifications.push(notify),
      world: entry.world,
      states: { view: states, world: entry.states },
      time: input.time,
      delta: input.delta,
      historyValid: !reset && camera !== null,
      storage: storageOf,
      measure,
    })
    const far = plan.far ? host.modules.far : undefined
    const validate = () => {
      if (!plan.far) return
      if (!display || !far?.far)
        throw fault(
          'farReceipt',
          ['display', id],
          'A far view requires a prepared display group and session.',
        )
      far.far.validate(context.of(far), core.generation, !!input.cut)
    }
    validate()
    const values = context.inputs(ready.inputs)
    const snapshot =
      shadow?.cycle && frozen?.cycle === shadow.cycle
        ? frozen
        : shadow?.cycle && shadow.remaining
          ? captureShadow(shadow.cycle, device, ready, at.rooms, values)
          : undefined
    if (shadow?.cycle) {
      shadow.cull = snapshot?.cull
      measure('render.shadow.deformation.bytes', snapshot?.bytes ?? 0)
      measure(
        'render.shadow.deformation.transferBytes',
        snapshot !== frozen ? (snapshot?.transferBytes ?? 0) : 0,
      )
    }
    const candidate = core.retention?.candidate(
      identity,
      world,
      values,
      snapshot !== frozen ? snapshot?.bytes : 0,
      snapshot !== frozen ? snapshot?.transferBytes : 0,
    )
    const external: ExternalSizes = Object.fromEntries(
      at.sized.map((item) => {
        const { module, run } = host.modules.size(item)!
        return [item, run(context.of(module))]
      }),
    )
    const knownGeneration = (item: Id) =>
      keys.resources.has(item)
        ? core.shared.generation(keys.resources.get(item)!)
        : at.generations.get(item)
    const generationOf = (item: Id) => storageOf(item)?.generation ?? 0
    const lostSince = () =>
      [...ready.resources.keys()].filter((item) => generationOf(item) !== knownGeneration(item))
    const readState = () => core.shared.bring(at.schedule, keys, base + frame)
    const request = (lost: readonly Id[], budget?: number, sequence = frame): FrameRequest => ({
      sequence,
      time: input.time,
      delta: input.delta,
      frame: base + frame,
      cut,
      inputs: values,
      sizes: { render: renderSize, output: outputSize },
      external,
      lost,
      levers: Object.fromEntries(levers),
      cycleOrder: settings.cycleOrder,
      budget,
    })
    const inputNotifications = notifications
    const frameWarnings: string[] = []
    const resourcesOf = (selection: FrameSelection) => {
      const names = new Set<Id>()
      for (const id of selection.shared)
        for (const resource of facts.cycles.get(id)!.makes) names.add(resource)
      return names
    }
    function stage(): StagedView {
      const advance = frameDemand(readState(), request(lostSince(), settings.cycleBudget))
      const shared = new Map<Id, { key: string; signature: unknown }>()
      for (const [id, key] of keys.cycles) {
        const spec = facts.cycles.get(id)!
        // A shared prepass must be executable before any participating view draws.
        if (
          spec.outside.some((used) => {
            const source = facts.resources.get(used)?.cycle
            return !source || !keys.cycles.has(source.cycle.id)
          })
        )
          throw fault('sharedDependency', ['cycles', id], 'A shared cycle depends on view-local work.', {
            id,
          })
        const usesView = spec.members.some((i) => {
          const pass = plan.passes[i]
          if (!('program' in pass.pass)) return true
          return [pass.pass.program, ...modulesOf(plan, pass)].some((item) =>
            /\bview\s*\./.test(item.code),
          )
        })
        const controls = spec.rate ? [...spec.levers, spec.rate] : spec.levers
        const signature = {
          inputs: spec.inputs.map((name) => [name, values[name]]),
          levers: controls.map((lever) => [lever.id, levers.get(lever.id) ?? lever.initial]),
          storage: spec.makes.map((name) => [name, advance.sizes[name]]),
          programs: spec.members.map((i) => ready.programs[i].map((p) => p.linked.key)),
          ...(usesView && { camera: settings.camera, renderSize, outputSize }),
        }
        shared.set(id, { key, signature })
      }
      return {
        id,
        core,
        budget: settings.cycleBudget,
        candidate,
        shared,
        current,
        demand: advance.due,
        held: advance.held,
        pinShared() {
          const saved = readState().cycles
          const generations = [...shared.keys()].flatMap((name) =>
            facts.cycles.get(name)!.makes.map((resource) => [resource, generationOf(resource)] as const),
          )
          return () => {
            const cycles = readState().cycles
            return (
              [...shared.keys()].every((name) => saved[name] === cycles[name]) &&
              generations.every(([name, generation]) => generationOf(name) === generation)
            )
          }
        },
        prefill(sequence) {
          validate()
          core.uploads.begin?.(sequence)
          // Warm only isolated, persistent packed ranges. Keep a partial cold
          // allocation across unsubmitted boundaries without running the graph.
          const owner = far?.far?.residency
          if (owner && far?.prefill && far.far) {
            const limits = far.far.limits(plan.work?.policy.limits)
            far.prefill(context.of(far), owner, (resource) => {
              const room = at.rooms.find((r) => r.ids.length === 1 && r.ids[0] === resource && !r.shared)
              const size = advance.sizes[resource]
              if (
                !room ||
                !size ||
                ready.resources.get(resource)?.resource.lifetime.kind !== 'persistent'
              )
                throw fault('storage', [resource], 'Cold prefill requires a dedicated persistent range.')
              const shape = room.shape(size)
              pool.admit([{ key: room.key, shape, grow: false, budget: room.budget }], limits)
              const storage = pool.ensure(room.key, shape, undefined, false, room.budget)
              return {
                generation: storage.generation,
                write: (offset, data) => uploads.now(storage, 0, { kind: 'buffer', offset }, data),
              }
            })
          }
        },
        submit(selection, budget, onSubmitted, ticket) {
          if (!current()) throw fault('frameIdentity', ['views', id], 'The staged view changed.')
          // Recheck an unsubmitted retry after a possible lease cancellation.
          validate()
          // A confirmed rejection preserves encoded-only writes, unless a resize
          // replaced their old handles or a host operation wrote immediately.
          const before = new Map(at.rooms.map((room) => [room.key, pool.get(room.key)?.handles]))
          try {
            return execute(selection, budget, onSubmitted, ticket)
          } catch (error) {
            if (codeOf(error) === 'render.deviceLost') host.lost(core, reasonOf(error))
            else {
              const names = resourcesOf(selection)
              const shared = selection.phase === 'shared'
              const clean =
                codeOf(error) === 'render.frameDropped' &&
                !plan.passes.some(
                  ({ pass }) =>
                    pass.type === 'host' &&
                    shared === (pass.cycle !== undefined && selection.shared.has(pass.cycle)),
                )
              const keep = new Set(
                at.rooms
                  .filter(
                    (room) =>
                      names.has(room.ids[0]) !== shared ||
                      ((clean ||
                        (codeOf(error) === 'render.frameDropped' &&
                          !!world.deformations &&
                          isShadowMap(room))) &&
                        pool.get(room.key)?.handles === before.get(room.key)),
                  )
                  .map((room) => room.key),
              )
              core.pool.drop(at, keep)
              if (
                !shared &&
                keep.size !== at.rooms.length &&
                (codeOf(error) !== 'render.frameDropped' || !entry.world.deformations)
              )
                camera = null
            }
            throw error
          }
        },
      }
    }
    function execute(
      selection?: FrameSelection,
      budget = settings.cycleBudget,
      onSubmitted?: (receipt: SubmissionReceipt) => void,
      ticket?: Ticket,
    ) {
      try {
        return run(selection, budget, onSubmitted, ticket)
      } finally {
        if (selection?.phase !== 'shared') snapshot?.discard()
      }
    }
    function run(
      selection?: FrameSelection,
      budget = settings.cycleBudget,
      onSubmitted?: (receipt: SubmissionReceipt) => void,
      ticket?: Ticket,
    ) {
      const shared = selection?.phase === 'shared'
      const protectedResources = selection && resourcesOf(selection)
      notifications = shared ? [] : [...inputNotifications]
      const state = readState()
      const schedule = (lost: readonly Id[]) => {
        if (!shared) plans++
        return selection
          ? schedulePhase(state, request(lost, budget, selection.sequence), selection)
          : scheduleFrame(state, request(lost, budget))
      }
      const lost = lostSince()
      let scheduled = schedule(lost)
      if (shared && scheduled.decisions.every((d) => d.parts === 0)) return scheduled.decisions
      const limits = far?.far?.limits(plan.work?.policy.limits) ?? plan.work?.policy.limits
      if (limits)
        pool.admit(
          at.rooms.flatMap((room) => {
            const size = scheduled.sizes[room.ids[0]]
            return size
              ? [{ key: room.key, shape: room.shape(size), grow: room.shared, budget: room.budget }]
              : []
          }),
          limits,
        )
      const number = host.nextFrame(view, shared ? -1 : frame)
      const encoder = device.begin(number)
      const { sizes } = scheduled
      for (const room of at.rooms) {
        if (protectedResources && protectedResources.has(room.ids[0]) !== shared) continue
        pool.ensure(
          room.key,
          room.shape(sizes[room.ids[0]]),
          encoder,
          room.shared,
          room.budget,
          room.sceneVertices,
        )
      }
      // Storage that had to be made anew has lost what the schedule relies on.
      const gone = lostSince().filter((item) => !lost.includes(item))
      if (gone.length) scheduled = schedule([...lost, ...gone])

      const jitter = settings.jitter ?? ready.readsJitter
      const viewFrame = {
        render: renderSize,
        output: outputSize,
        frame,
        time: input.time,
        delta: input.delta,
        jitter,
      }
      const main = cameraValues(settings.camera, { ...viewFrame, previous: reset ? null : camera })
      const block = packUniforms(viewLayout, main.values)
      const cycleViews = new Map<Id, CycleViews>()
      const viewsOf = (cycle: Id): CycleViews =>
        cycleViews.get(cycle) ??
        (keys.cycles.has(cycle) ? core.shared.views(keys.cycles.get(cycle)!) : at.cycles.get(cycle)) ?? {
          current: null,
          completed: null,
        }
      const viewBlock = (step: PassStep): Uint8Array => {
        if (snapshot && /^shadow\.update\d+\.(solid|masked)$/.test(step.pass))
          return snapshot.block(block)
        const { cycle } = plan.passes[step.index].pass
        if (cycle === undefined || !facts.cycles.has(cycle)) return block
        const known = viewsOf(cycle)
        if (step.captured !== base + frame) return known.current?.block ?? block
        if (cycleViews.has(cycle)) return known.current!.block
        // The history of a cycle is its last complete result, however long ago that was.
        const completed = !reset && state.cycles[cycle]?.completed ? known.completed : null
        const seen = cameraValues(settings.camera, { ...viewFrame, previous: completed })
        const made: Capture = { block: packUniforms(viewLayout, seen.values), camera: seen.next }
        cycleViews.set(cycle, { current: made, completed: known.completed })
        return made.block
      }

      let uploadLimit = host.uploadBudget
      const advance = () => {
        if (uploadLimit > 0) uploadLimit -= uploads.advance(uploadLimit)
      }
      if (!shared) advance()
      const cpu = new Map<Id, number>()
      const count: DrawCount = { calls: 0, instances: 0, triangles: 0, unknown: 0 }
      const now = frame
      let accepted = false
      for (const step of scheduled.steps) {
        const before = performance.now()
        runStep(step, {
          encoder,
          ready,
          sizes,
          storage:
            snapshot && step.kind === 'pass' && step.pass.startsWith('shadow.update')
              ? (item) => snapshot.storage(item, storageOf(item), encoder)
              : storageOf,
          placeholders: core.placeholders,
          viewBlock,
          host(planned, running) {
            const { pass } = planned
            if (pass.type !== 'host') return
            const { module, run } = host.modules.operation(pass.operation)
            run(context.of(module, { planned, step: running }))
            advance()
          },
          deliver(to, pixels) {
            pixels.then(
              (found) => {
                if (!accepted || at !== instance || disposed) return
                if ((readbacks.get(to)?.frame ?? -1) < now)
                  readbacks.set(to, { frame: now, pixels: found })
                if (onReadback) {
                  try {
                    onReadback({
                      view: id,
                      frame: now,
                      submission: number,
                      to,
                      pixels: { ...found, data: found.data.slice() },
                    })
                  } catch (error) {
                    // Completion observers cannot invalidate a successful GPU submission.
                    frameWarnings.push(String(error))
                  }
                }
              },
              (error: unknown) => {
                const code = codeOf(error)
                if (
                  accepted &&
                  at === instance &&
                  code !== 'render.frameDropped' &&
                  code !== 'render.deviceLost'
                )
                  failure = error
              },
            )
          },
          present(from, copy) {
            const [width, height] = outputSize
            const { place } = settings
            device.resize(...(place?.canvas ?? outputSize))
            encoder.present(
              storageOf(from)!.handles[copy] as DeviceTexture,
              place && { x: place.x, y: place.y, width, height },
            )
          },
          fill: uploads.now,
          count,
        })
        // A policy may explicitly order low-priority passes after presentation.
        // Preserve one timing interval set and one adoption for the logical frame.
        if (step.kind === 'pass' && plan.passes[step.index].pass.type === 'present'
          && step !== scheduled.steps.at(-1) && !shared && (!selection || selection.shared.size === 0)) encoder.submitPending?.()
        if (step.kind === 'pass')
          cpu.set(step.pass, (cpu.get(step.pass) ?? 0) + performance.now() - before)
      }
      try {
        encoder.submit()
      } catch (error) {
        if (!shared && codeOf(error) !== 'render.frameDropped') {
          ticket?.submitted(candidate, null)
          snapshot?.submitted(ticket)
          snapshot?.retire()
          if (frozen !== snapshot) frozen?.retire()
          frozen = undefined
        }
        if (
          !selection ||
          codeOf(error) === 'render.frameDropped' ||
          codeOf(error) === 'render.deviceLost'
        )
          throw error
        throw fault('submission', ['views', id], reasonOf(error), { retry: false }, 'effect')
      }
      accepted = true
      if (!shared) {
        submitted++
        snapshot?.submitted(ticket)
        if (frozen !== snapshot) frozen?.retire()
        frozen = shadow?.remaining ? snapshot : undefined
        if (!frozen) snapshot?.retire()
        if (ticket && candidate) {
          const pins = Object.entries(scheduled.state.cycles).flatMap(([key, state]) =>
            state.part && state.captured ? [JSON.stringify([key, state.captured.frame])] : [],
          )
          if (frozen) pins.push(frozen.cycle)
          ticket.submitted(candidate, pins)
        } else core.retention?.forget(identity)
      }
      const receipt: SubmissionReceipt | undefined =
        selection &&
        Object.freeze({
          sequence: selection.sequence,
          time: input.time,
          delta: input.delta,
          cut: !!input.cut,
          owner: shared ? null : id,
          view: shared ? null : id,
          deviceGeneration: core.generation,
          submission: number,
          frame: shared ? null : frame,
          planHash: plan.hash,
          passes: Object.freeze(
            scheduled.steps.flatMap((step) => (step.kind === 'pass' ? [step.index] : [])),
          ),
          ...(shared && {
            sharedWork: Object.freeze({
              metrics: Object.freeze({
                ...Object.fromEntries(metrics),
                'render.draw.calls': count.calls,
                'render.draw.instances': count.instances,
                'render.geometry.triangles': count.triangles,
                'render.draw.uncounted': count.unknown,
              }),
              passes: Object.freeze(
                scheduled.passes.flatMap(({ pass, state }, k) =>
                  state === 'ran' || state === 'part'
                    ? [
                        Object.freeze({
                          pass,
                          feature: plan.passes[k].feature,
                          state,
                          cpu: cpu.get(pass) ?? 0,
                          gpu: null,
                        }),
                      ]
                    : [],
                ),
              ),
            }),
          }),
          size: Object.freeze([...settings.size] as const),
          scale: Object.freeze([...settings.scale] as const),
        })
      if (receipt && !shared) owners.set(receipt, new WeakRef(view))
      if (receipt && onSubmitted) {
        try {
          onSubmitted(receipt)
        } catch (error) {
          // An observer must not turn an accepted submission into a retry.
          frameWarnings.push(String(error))
        }
      }

      for (const [cycle, { completed }] of Object.entries(scheduled.state.cycles)) {
        const seen = viewsOf(cycle)
        if (completed && completed !== state.cycles[cycle]?.completed)
          cycleViews.set(cycle, { current: null, completed: seen.current?.camera ?? seen.completed })
        else cycleViews.set(cycle, seen)
      }
      const publishKeys: SharedKeys = protectedResources
        ? {
            resources: new Map(
              [...keys.resources].filter(([resource]) => protectedResources.has(resource) === shared),
            ),
            cycles: shared ? keys.cycles : new Map(),
          }
        : keys
      core.shared.keep(scheduled.state, publishKeys, generationOf, viewsOf)
      if (shared) {
        notify(cpu)
        return scheduled.decisions
      }
      at.cycles = cycleViews
      at.schedule = scheduled.state
      at.generations = new Map([...ready.resources.keys()].map((item) => [item, generationOf(item)]))
      camera = main.next
      shown = surface
      shownWorld = entry.world.id
      const all = pool.all()
      const compiled = core.pipelines.statistics()
      last = {
        submission: number,
        deviceGeneration: core.generation,
        time: input.time,
        frame,
        scheduled,
        cpu,
        metrics: {
          ...Object.fromEntries(metrics),
          'render.frame.cpu.duration': performance.now() - began,
          'render.draw.calls': count.calls,
          'render.draw.instances': count.instances,
          'render.geometry.triangles': count.triangles,
          'render.draw.uncounted': count.unknown,
          ...poolMetrics(all),
          'render.shader.compile.duration': compiled.milliseconds,
          'render.pipeline.cache.hit': compiled.hits,
          'render.pipeline.cache.miss': compiled.misses,
          'render.streaming.upload.bytes': uploads.take(),
          'render.streaming.pending.requests': uploads.pending(),
        },
      }
      frame++
      notify(cpu)
      return scheduled.decisions
    }
    function notify(executed: ReadonlyMap<Id,number>) {
      const ran=(id:Id)=>executed.has(id)
      warnings = frameWarnings
      for (const send of notifications) {
        try {
          send(ran)
        } catch (error) {
          warnings.push(String(error))
        }
      }
    }
    return { stage, execute, candidate }
  }

  async function capture(
    resource: Id,
    at: Readonly<{ mip?: number; layer?: number; region?: import('../device/types').Rect }> = {},
  ): Promise<Pixels> {
    const { core, ready, roomOf, rooms } = current()
    if (!host.ready() || !last || last.scheduled.state.plan !== ready.plan)
      throw fault('notRendered', ['resources', resource], 'Render a frame before you capture one.', {
        view: id,
      })
    const planned = ready.resources.get(resource)
    if (!planned)
      throw fault('unknownResource', ['resources', resource], `The plan has no resource ${resource}.`, {
        resource,
        known: [...ready.resources.keys()],
      })
    const ran = new Set(
      last.scheduled.passes.flatMap((item) =>
        item.state === 'ran' || item.state === 'part' ? [item.pass] : [],
      ),
    )
    const room = rooms.find((item) => item.key === roomOf.get(resource))!
    const later = room.ids.find((other) => {
      const item = ready.resources.get(other)!
      return (
        other !== resource && item.first > planned.last && item.writers.some((pass) => ran.has(pass))
      )
    })
    if (later !== undefined)
      throw fault(
        'notRetained',
        ['resources', resource],
        `${later} has reused the storage of ${resource}. Create the view with \`retain\` to capture it.`,
        { resource, reusedBy: later },
      )
    const storage = core.pool.get(room.key)!
    const handle = storage.handles[last.scheduled.current[resource] ?? 0]
    const encoder = core.device.begin(host.nextFrame(view, -1))
    const { mip = 0, layer = 0 } = at
    const pixels = encoder.read(
      storage.shape.kind === 'texture'
        ? { texture: handle as DeviceTexture, mip, layer }
        : (handle as DeviceBuffer),
      at.region,
    )
    encoder.submit()
    return pixels
  }

  const view: View = {
    id,
    get deviceGeneration() {
      return host.core().generation
    },
    get plan() {
      return current().ready.plan
    },
    update,
    render,
    stage(input, display) {
      const at = current()
      if (host.ready() !== at.core) throw fault('deviceLost', ['views', id], 'The device is not ready.')
      if (failure !== null) {
        const error = failure
        failure = null
        throw error
      }
      return prepareFrame(at, input, true, display).stage()
    },
    capture,
    async show(wanted) {
      assertOpen()
      if (wanted === (pending?.show !== undefined ? pending.show : settings.show)) return building
      pending = { ...pending, show: wanted }
      return start()
    },
    setLever(lever, value) {
      const found = current().ready.plan.levers.find((item) => item.id === lever)
      if (!found)
        throw fault('unknownLever', ['levers', lever], `The plan has no lever ${lever}.`, {
          lever,
          known: current().ready.plan.levers.map((item) => item.id),
        })
      const [low, high] = [Math.min(...found.levels), Math.max(...found.levels)]
      if (!(value >= low && value <= high))
        throw fault('outOfRange', ['levers', lever], `Lever ${lever} goes from ${low} to ${high}.`, {
          lever,
          value: String(value),
        })
      levers.set(lever, value)
      configuration++
    },
    inspect(): ViewReport {
      const { core, ready, roomOf, facts } = current()
      const scheduled = last?.scheduled.state.plan === ready.plan ? last.scheduled : null
      if (host.ready() === core) host.collectTimings()
      const summary = report({
        id,
        world: entry.world.id,
        renderSize: renderSizeOf(settings),
        outputSize: settings.size,
        ready,
        execution: {
          plans,
          submitted,
          adopted: frame,
          warnings: [...warnings],
          cycles: scheduled?.decisions ?? [],
          ...(scheduled &&
            settings.cycleOrder === 'dependency' && {
              reads: frequencyReads(facts, scheduled),
              completions: scheduled.decisions.flatMap(({ id, update }) => {
                const sample = scheduled.state.cycles[id]?.completed
                return update === 'frequency' && sample
                  ? [
                      {
                        id,
                        capturedTime: sample.time,
                        age: last!.time - sample.time,
                        inputRevisions: { ...sample.revisions },
                      },
                    ]
                  : []
              }),
            }),
        },
        last: last?.scheduled.state.plan === ready.plan ? last : null,
        timing,
        roomOf,
        storage: (item) => core.pool.get(roomOf.get(item) ?? ''),
      })
      const far =
        ready.plan.far &&
        summary.submission !== undefined &&
        host.modules.far?.far?.report(id, summary.submission)
      return far ? { ...summary, far } : summary
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const [module, value] of states) module.releaseView?.(value)
      states.clear()
      serial++
      instance?.core.retention?.forget(identity)
      frozen?.retire()
      frozen = undefined
      if (instance) retire(instance, true)
      instance = null
      probe = createSceneProbe()
      host.leaveWorld(entry.world.id, identity)
      readbacks.clear()
      host.closed(view)
    },
    build: start,
    revive() {
      start().catch((error: unknown) => {
        stuck = error
      })
    },
    forget() {
      frozen = undefined
      instance?.core.retention?.forget(identity)
      // Handles of a lost device are dead, so there is nothing to release.
      instance = null
      probe = createSceneProbe()
      last = null
      camera = null
      timing = null
      shown = ''
      shownWorld = null
      for (const [module, value] of states) module.releaseView?.(value)
      states = new Map<HostModule, unknown>()
      readbacks.clear()
    },
    measured(found) {
      timing = found
    },
  }
  return view
}

function poolMetrics(all: readonly Storage[]): Record<string, number> {
  const copies = (kind: Storage['shape']['kind']) =>
    all.reduce((sum, { shape }) => sum + (shape.kind === kind ? shape.copies : 0), 0)
  return {
    'render.resource.allocated.bytes': all.reduce((sum, { shape }) => sum + storageBytes(shape), 0),
    'render.resource.texture.count': copies('texture'),
    'render.resource.buffer.count': copies('buffer'),
  }
}
