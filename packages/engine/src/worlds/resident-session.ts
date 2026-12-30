import { z } from 'zod'
import { id } from '../identifier.js'
import { freeze, sameData } from '../declarations.js'
import { decode, encodeCheckpoint } from '../cpu/wire.js'
import type { CpuLease } from '../cpu/internal.js'
import { asIssue, EngineFault, err, issue, ok, type EngineIssue } from '../result.js'
import { linked, planFor, type IR, type Plan } from '../declaration/compiler.js'
import { check } from '../declaration/data.js'
import { requestSchema, type Declaration, type Request } from '../declaration/schema.js'
import { cancelled } from './evaluate.js'
import { readWorldSnapshot, requirePortable } from './snapshot.js'
import type { WorldHandle, WorldOutput } from './runtime.js'
import type { Placement } from './placements.js'
import type { Connection } from './routes.js'
import type { WorldPlan } from './plan.js'
import { claimWorld, worldCapacity } from './view.js'
import {
  ceilings,
  driverFor,
  fail,
  methods,
  worldBuild,
  worldDriverSchema,
  worldDriveSchema,
  worldLimitsSchema,
  type AsyncWorldSession,
  type AsyncWorldRuntime,
  type Common,
  type Method,
  type Control,
  type WorldSelection,
  type WorldCheckpoint,
  type WorldSessionOptions,
  type WorldDrive,
} from './resident.js'
import { bytes, checksum, checkSize, Owners } from './resident-transport.js'
import { Commands, groups, State } from './resident-command.js'
import type { Image, Installation } from './resident-worker.js'

type Decision = Pick<WorldSelection, 'reason' | 'requested' | 'sourcePath' | 'profileId' | 'cause'>
function identity(source: Installation) {
  return { ir: source.ir, managed: source.managed, ...(source.driver && { driver: source.driver }) }
}
type Resume = {
  source: ReturnType<typeof identity>
  contextVersion: number
  initial?: IR
  instances?: IR['instances']
  locations: [string, number][]
  commit: number
  revision: number
  generation: number
  worlds: WorldHandle[]
  managed: [string, WorldHandle][]
  edges: Connection[]
  diagnostics: EngineIssue[]
  slots: [string, unknown][]
  drivers: [string, import('./resident.js').WorldData][]
  images: Image[]
}
function write(
  source: Installation,
  initial: IR | undefined,
  state: State,
  commit: number,
  images: Image[],
): WorldCheckpoint {
  const record: Resume = {
    source: identity(source),
    contextVersion: state.contextVersion,
    initial,
    instances: state.ir?.instances,
    locations: [...state.location],
    commit,
    revision: state.revision,
    generation: state.generation,
    worlds: state.list(),
    managed: [...state.initial],
    edges: state.edges,
    diagnostics: state.diagnostics,
    slots: [...state.slots],
    drivers: [...state.drivers],
    images,
  }
  const [body] = encodeCheckpoint(record).parts
  const data = new Uint8Array(body.length + 4)
  data.set(body, 4)
  new DataView(data.buffer).setUint32(0, checksum(body))
  return { version: 1, data }
}

function read(saved: WorldCheckpoint, source: Installation, initial: IR | undefined) {
  const invalid = () => fail('snapshot', ['resume', 'data'])
  const data = saved.data
  if (saved.version !== 1 || !(data instanceof Uint8Array) || data.length < 5) return invalid()
  const body = data.subarray(4)
  if (checksum(body) !== new DataView(data.buffer, data.byteOffset).getUint32(0)) return invalid()
  const value = decode([body]) as Resume
  if (
    !sameData(value.source, identity(source)) ||
    !sameData(value.initial, initial) ||
    !Array.isArray(value.images) ||
    value.slots.length > 64 ||
    !Number.isSafeInteger(value.commit) ||
    value.commit < 0
  )
    return invalid()
  return value
}
async function restore(state: State, owners: Owners, saved: Resume, placed = false) {
  const invalid = () => fail('snapshot', ['resume'])
  const locations = new Map(saved.locations)
  if (!placed && saved.images.length === state.width) state.location = locations
  else if (!placed) {
    const joined = groups(
      saved.worlds.map((h) => h.id),
      [
        ...saved.edges.map((e) => [e.from.id, e.to.id]),
        ...Array.from({ length: state.width }, (_, slot) =>
          [...state.location].filter(([, n]) => n === slot).map(([id]) => id),
        ).filter((a) => a.length),
      ],
    )
    for (const component of joined) state.assign(component)
  }
  const images: Image[] = owners.slots.map(() => ({
    worlds: [],
    connections: [],
    roots: saved.images[0].roots,
  }))
  for (const [slot, image] of saved.images.entries()) {
    for (const world of image.worlds) {
      const { id, generation } = world.handle
      if (locations.get(id) !== slot || generation > saved.generation) invalid()
      images[state.slot(id)].worlds.push(world)
    }
  }
  for (const edge of saved.edges) {
    if (state.slot(edge.from.id) !== state.slot(edge.to.id)) invalid()
    images[state.slot(edge.from.id)].connections.push(edge)
  }
  const attached = (await owners.install(saved.commit, images)).flat()
  const found = new Map(attached.map((meta) => [meta.handle.id, meta]))
  if (found.size !== saved.worlds.length || attached.length !== found.size) invalid()
  for (const handle of saved.worlds) {
    const meta = found.get(handle.id) ?? invalid()
    if (!sameData(meta.handle, handle)) invalid()
    state.accept(meta)
  }
  for (const [key, value] of saved.slots) {
    const snapshot = readWorldSnapshot(value)
    state.verify(snapshot)
    state.slots.set(key, snapshot)
  }
  state.drivers = new Map(saved.drivers)
  state.edges = saved.edges.map((e) =>
    Object.freeze({
      ...e,
      from: state.resolve(e.from.id, e.from.generation),
      to: state.resolve(e.to.id, e.to.generation),
    }),
  )
  state.initial = new Map(saved.managed.map(([key, handle]) => [key, state.bind(handle)]))
  state.diagnostics = saved.diagnostics
  state.revision = saved.revision
  state.generation = saved.generation
  state.contextVersion = saved.contextVersion
  if (state.ir) state.ir = freeze({ ...state.ir, instances: saved.instances ?? invalid() })
}

function portable(library: WorldPlan) {
  for (const [i, def] of library.ir.definitions.entries()) {
    requirePortable(library, library.definition(def.id).plan, ['definitions', i, 'game'])
    if (def.execution.budgetMs !== undefined)
      fail('unsupported', ['definitions', i, 'execution', 'budgetMs'])
  }
  for (const [i, scene] of library.ir.scenes.entries())
    requirePortable(library, library.scene(scene.id), ['scenes', i, 'game'])
}
function select(
  options: WorldSessionOptions,
  source: Installation,
  group: string[][],
  library: WorldPlan,
  plan?: Plan,
): Decision {
  const { mode: requested = 'auto', pool, profile, deployment } = options
  const choose = (reason: Decision['reason'], cause?: EngineIssue): Decision => ({
    requested,
    reason,
    sourcePath: cause?.path ?? [],
    ...(cause && { cause }),
    ...(reason === 'measured' && { profileId: profile!.reportId }),
  })
  if (requested === 'serial') return choose('requested')
  try {
    portable(library)
    if (!pool) {
      if (requested === 'parallel') fail('unsupported', ['pool'])
      return choose('no-pool')
    }
    const cap = worldCapacity(pool) ?? fail('unsupported', ['pool'])
    if (requested === 'parallel') return choose('requested')
    if (!profile || !plan || !Object.keys(plan.ir.instances).length) return choose('unmeasured')
    if (
      profile.version !== 1 ||
      !profile.reportId ||
      profile.workers !== pool.size ||
      pool.size !== cap.size ||
      profile.build !== source.build ||
      source.batchBytes !== ceilings.batchBytes ||
      !deployment ||
      profile.environment !== deployment.environment ||
      profile.observation !== deployment.observation ||
      profile.planId !== plan.hash ||
      !sameData(profile.declaration, plan.ir) ||
      !sameData(profile.groups, group) ||
      !sameData(profile.driver, source.driver) ||
      options.resume
    )
      return choose('profile-mismatch')
    if (cap.used || cap.retiring) return choose('busy')
    return choose('measured')
  } catch (error) {
    if (requested === 'parallel') throw error
    return choose('unsupported', asIssue(error))
  }
}
type PublicationGuard = (batch: {
  outputs: readonly WorldOutput[]
  pending: number
  steps: number
}) => void
const controls = new WeakMap<AsyncWorldSession, Session>()
// A policy wrapper delegates all commands to the same publication boundary.
export function aliasPolicySession(
  original: AsyncWorldSession,
  wrapped: AsyncWorldSession,
): Pick<Session, 'drive' | 'dispatch'> {
  const live = controls.get(original) ?? fail('stale')
  controls.set(wrapped, live)
  return live
}
// The room controller, never the guest declaration, owns the publication fence.
export function setPublicationGuard(
  session: AsyncWorldSession,
  guard: PublicationGuard,
  maxSteps?: number,
): void {
  const live = controls.get(session) ?? fail('stale')
  live.guard = guard
  live.stepLimit = maxSteps
}
const cachedBytes = new WeakMap<object, number>()
function metadataBytes(state: State) {
  // Slot values are immutable until replaced. Count their detached copy once.
  let total = bytes([state.edges, state.diagnostics, [...state.location], [...state.drivers]])
  for (const meta of state.worlds.values()) total += meta.scratch
  for (const [key, value] of state.slots) {
    const size = cachedBytes.get(value) ?? bytes(value)
    cachedBytes.set(value, size)
    total += size + bytes(key)
  }
  return total
}
type Job = {
  bytes: number
  run: () => Promise<unknown>
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}
class Session {
  guard?: PublicationGuard
  stepLimit?: number
  private readonly queue: Job[] = []
  private pendingBytes = 0
  private closing?: Promise<void>
  private stopped = false
  private running?: Promise<void>
  private readonly portable: boolean
  private detach?: () => void
  constructor(
    private readonly owners: Owners,
    private state: State,
    private readonly options: WorldSessionOptions,
    private readonly source: Installation,
    private readonly selection: Decision,
    private readonly initial?: IR,
    private readonly policy = false,
  ) {
    try {
      portable(state.library)
      this.portable = true
    } catch {
      this.portable = false
    }
    this.detach = owners.lease?.onClose(() => {
      void this.close().catch(() => {})
    })
  }
  async startPlan(plan: Plan) {
    const command = new Commands(this.state, this.owners)
    await command.start(plan)
    if (command.changed) await this.owners.publish(undefined, metadataBytes(this.state))
    return command.outputs
  }
  publish(outputs: WorldOutput[]) {
    this.owners.lastPublished = this.owners.commit
    if (outputs.length && this.options.onPublished) {
      try {
        this.options.onPublished(freeze({ commit: this.owners.lastPublished, outputs }))
      } catch (error) {
        this.state.issue(
          issue('world.observer', {
            phase: 'effect',
            cause: asIssue(error),
            context: { committed: true },
          }),
        )
      }
    }
  }
  execution(): WorldSelection {
    const { lease } = this.owners
    return freeze({
      ...this.selection,
      selected: lease ? 'resident' : 'serial',
      slots: lease?.slots.length ?? 0,
      lastPublished: this.owners.lastPublished,
      pending: this.queue.length + Number(!!this.running),
      bytes: this.stopped ? 0 : this.owners.managed,
      owners: this.stopped
        ? []
        : this.state.list().map((world) => {
            const slot = this.state.slot(world.id)
            return {
              world,
              slot: lease?.slots[slot] ?? 0,
              ownerGeneration: lease?.generations[slot] ?? 0,
            }
          }),
    })
  }
  private start(job: Job) {
    const finish = () => {
      this.owners.adjustQueue(-job.bytes)
      this.running = undefined
      if (!this.closing) {
        const next = this.queue.shift()
        if (next) {
          this.pendingBytes -= next.bytes
          this.start(next)
        }
      }
    }
    this.running = Promise.resolve()
      .then(job.run)
      .then(
        (value) => {
          finish()
          job.resolve(value)
        },
        (error) => {
          finish()
          job.reject(error)
        },
      )
  }
  private enqueue<T>(size: number, run: () => Promise<T>) {
    if (this.closing) fail('closed')
    if (this.running) {
      checkSize(this.owners.limits.pendingRequests, this.queue.length + 1)
      checkSize(this.owners.limits.pendingBytes, this.pendingBytes + size)
    }
    this.owners.adjustQueue(size)
    return new Promise<T>((resolve, reject) => {
      const job: Job = { bytes: size, reject, run, resolve: (value) => resolve(value as T) }
      if (this.running) {
        this.queue.push(job)
        this.pendingBytes += size
      } else this.start(job)
    })
  }
  private command<T>(
    size: number,
    write: boolean,
    execute: (commands: Commands) => Promise<T>,
    signal?: AbortSignal,
    progressed?: () => void,
  ) {
    return this.enqueue(size, async () => {
      if (signal?.aborted) {
        this.owners.preventReuse()
        throw cancelled()
      }
      const next = this.state.copy()
      const command = new Commands(next, this.owners, signal, this.stepLimit)
      const canSave =
        this.portable && [...this.state.worlds.values()].every((m) => m.status !== 'failed')
      const before = this.owners.commit
      let value: T | undefined
      let failure: EngineIssue | undefined
      try {
        this.owners.begin(write, canSave, this.state)
        try {
          value = await execute(command)
        } catch (error) {
          failure = asIssue(error)
          if (
            !command.changed ||
            failure.code.startsWith('world.worker') ||
            failure.kind === 'cancelled'
          )
            throw error
        }
        if (signal?.aborted) throw cancelled()
        if (command.changed) {
          this.guard?.({
            outputs: freeze(command.outputs),
            pending: [...next.worlds.values()].reduce((n, m) => n + m.pending.length, 0),
            steps: command.steps,
          })
          await this.owners.publish(signal, metadataBytes(next))
          this.state = next
          this.publish(command.outputs)
        } else this.owners.completeRead()
      } catch (error) {
        if (before === this.owners.commit && (!this.owners.lease || this.owners.lease.active)) {
          await this.owners.discard()
        }
        throw error
      }
      if (failure) throw new EngineFault(failure)
      // Measure each admitted call separately, including nested operation
      // groups. Paused worlds and observations do not advance the clock.
      if (command.steps > 0) progressed?.()
      return freeze(value as T)
    })
  }
  async low(op: Method, args: unknown[]) {
    try {
      // Preserve value inputs at admission and retain capability references
      // only for identity checks before execution.
      for (const arg of args) if (arg && typeof arg === 'object' && op !== 'restore') check(arg)
      const captured = structuredClone(args)
      const pins: (() => void)[] = []
      const world = (h: unknown) => pins.push(() => this.state.require(h as WorldHandle))
      const scene = (p: unknown) => pins.push(() => this.state.requireScene(p as Placement))
      switch (op) {
        case 'instantiate':
        case 'advance':
        case 'connections':
        case 'list':
          break
        case 'restore':
          if (args[2]) world(args[2])
          break
        case 'connect':
          world(args[1])
          world(args[2])
          break
        case 'disconnect': {
          const edge = args[0] as Connection
          pins.push(() => {
            if (!this.state.edges.includes(edge)) fail('stale')
          })
          captured[0] = edge
          break
        }
        case 'applyContext':
        case 'inspectContext':
          if (args[1]) world(args[1])
          break
        case 'readScene':
        case 'postScene':
        case 'unload':
          scene(args[0])
          break
        case 'place':
          world(args[0])
          if (args[3]) scene(args[3])
          break
        case 'post':
          world(args[0])
          if (args[3]) world((args[3] as { world: WorldHandle }).world)
          break
        default:
          world(args[0])
      }
      for (const check of pins) check()
      const write = ![
        'list',
        'connections',
        'inspectContext',
        'readScene',
        'read',
        'scenes',
        'inspect',
        'entity',
        'snapshot',
      ].includes(op)
      return await this.command(bytes(captured), write, async (c) => {
        for (const check of pins) check()
        return c.low(op, captured)
      })
    } catch (error) {
      throw new EngineFault(asIssue(error, 'runtime', 'world.invalid'))
    }
  }
  async dispatch(input: Request, control?: Control, progressed?: () => void) {
    try {
      check(input)
      const request = requestSchema.parse(input)
      const write = request.verb === 'execute' || request.verb === 'apply'
      return ok(
        await this.command(
          bytes(request),
          write,
          (c) => c.dispatch(request),
          control?.signal,
          progressed,
        ),
      )
    } catch (error) {
      return err(asIssue(error, 'runtime', 'runtime.request'))
    }
  }
  async drive(input: WorldDrive, control?: Control, progressed?: () => void) {
    try {
      if (!this.options.driver) fail('unsupported', ['driver'])
      check(input)
      const data = worldDriveSchema.parse(input)
      const targets = input.targets.slice(),
        shown = input.projection.targets.slice()
      for (const group of [targets, shown])
        if (new Set(group).size !== group.length) fail('duplicate', ['targets'])
      const ids = new Set(targets.map((h) => h.id))
      for (const id of Object.keys(data.inputs)) if (!ids.has(id)) fail('stale', ['inputs', id])
      const validate = () => {
        for (const h of [...targets, ...shown]) this.state.require(h)
      }
      validate()
      return ok(
        await this.command(
          bytes(data),
          !!targets.length,
          async (c) => {
            validate()
            return c.drive({ ...data, targets, projection: { ...data.projection, targets: shown } })
          },
          control?.signal,
          progressed,
        ),
      )
    } catch (error) {
      return err(asIssue(error, 'runtime', 'world.invalid'))
    }
  }
  async checkpoint() {
    try {
      return await this.enqueue(0, async () => {
        const images = await this.owners.checkpoint(this.state).catch(async (error) => {
          await this.owners.discard()
          throw error
        })
        return write(this.source, this.initial, this.state, this.owners.lastPublished, images)
      })
    } catch (error) {
      throw new EngineFault(asIssue(error, 'runtime', 'world.snapshot'))
    }
  }
  close() {
    if (!this.closing) {
      this.detach?.()
      if (this.running || this.queue.length) this.owners.preventReuse()
      for (const job of this.queue.splice(0)) job.reject(new EngineFault(issue('world.closed')))
      this.owners.adjustQueue(-this.pendingBytes)
      this.pendingBytes = 0
      this.closing = Promise.resolve(this.running)
        .then(() => this.owners.close(this.policy))
        .finally(() => {
          this.stopped = true
          this.state = new State(this.state.library, this.state.width)
        })
    }
    return this.closing
  }
}
function describeWorld(library: WorldPlan, options: WorldSessionOptions, plan?: Plan) {
  const { mode = 'auto', driver } = options
  const allowed = new Set([
    'mode',
    'pool',
    'driver',
    'coLocate',
    'limits',
    'resume',
    'profile',
    'deployment',
    'onPublished',
  ])
  for (const key of Object.keys(options)) if (!allowed.has(key)) fail('unsupported', [key])
  if (!['serial', 'auto', 'parallel'].includes(mode)) fail('unsupported', ['mode'])
  if (driver) driverFor(worldDriverSchema.parse(driver))
  if (options.onPublished !== undefined && typeof options.onPublished !== 'function')
    fail('unsupported', ['onPublished'])
  const limits = { ...ceilings }
  const reduced = worldLimitsSchema.parse(options.limits ?? {})
  for (const key of Object.keys(ceilings) as (keyof typeof ceilings)[])
    limits[key] = reduced[key] ?? ceilings[key]
  const coLocate = z.array(z.array(id).min(1)).parse(options.coLocate ?? [])
  const source: Installation = {
    batchBytes: limits.batchBytes,
    ir: library.ir,
    executionOptions: library.executionOptions,
    managed: !!plan,
    build: worldBuild(library, driver),
    ...(driver && { driver: worldDriverSchema.parse(driver) }),
  }
  const saved = options.resume && read(options.resume, source, plan?.ir)
  return { limits, coLocate, source, saved }
}
async function open(library: WorldPlan, options: WorldSessionOptions, plan?: Plan) {
  const { mode = 'auto', pool } = options
  const { limits, coLocate, source, saved } = describeWorld(library, options, plan)
  const sets = groups(Object.keys(plan?.ir.instances ?? {}), [
    ...(plan?.ir.routes ?? []).map((r) => [r.from.world.id, r.to.world.id]),
    ...coLocate,
  ])
  let selection = select(options, source, sets, library, plan)
  const initialize = async (parallel: boolean) => {
    const lease = parallel ? claimWorld(pool!, bytes(source) * (pool!.size + 1)) : undefined
    let owners: Owners | undefined
    try {
      owners = new Owners(library, source, limits, lease)
      const state = new State(library, owners.slots.length, plan)
      for (const group of sets) state.assign(group)
      if (saved) await restore(state, owners, saved)
      else await owners.install()
      return { owners, state }
    } catch (error) {
      await lease?.release()
      throw error
    }
  }
  const parallel = selection.reason === 'measured' || mode === 'parallel'
  let result
  try {
    result = await initialize(parallel)
  } catch (error) {
    if (!parallel || mode !== 'auto') throw error
    const cause = asIssue(error)
    selection = {
      requested: mode,
      reason: cause.code === 'world.workerBusy' ? 'busy' : 'incompatible',
      sourcePath: cause.path,
      cause,
    }
    result = await initialize(false)
  }
  const { owners, state } = result
  try {
    const command = new Commands(state, owners)
    if (!saved && plan) {
      await command.start(plan)
      if (command.changed) await owners.publish()
    }
    owners.saveHost(metadataBytes(state))
    const session = new Session(owners, state, { ...options }, source, selection, plan?.ir)
    session.publish(command.outputs)
    return session
  } catch (error) {
    await owners.close()
    throw error
  }
}
function common(s: Session): Common {
  return {
    execution: () => s.execution(),
    checkpoint: () => s.checkpoint(),
    drive: (input, control) => s.drive(input, control),
    close: () => s.close(),
  }
}
function declarationSession(session: Session): AsyncWorldSession {
  const api = Object.freeze({
    ...common(session),
    dispatch: (request: Request, control?: Control) => session.dispatch(request, control),
  })
  controls.set(api, session)
  return api
}
/** Open a declaration session with explicit placement and ordered publication. */
export async function runAsync(
  input: Plan | Declaration,
  options: WorldSessionOptions = {},
): Promise<AsyncWorldSession> {
  try {
    const plan = planFor(input)
    const session = await open(linked(plan), options, plan)
    return declarationSession(session)
  } catch (error) {
    throw new EngineFault(asIssue(error, 'runtime', 'world.invalid'))
  }
}
export async function openWorlds(
  library: WorldPlan,
  options: WorldSessionOptions = {},
): Promise<AsyncWorldRuntime> {
  try {
    const session = await open(library, options)
    const api = Object.fromEntries(
      methods.map((op) => [op, (...args: unknown[]) => session.low(op, args)]),
    )
    return Object.freeze({ ...common(session), ...api }) as AsyncWorldRuntime
  } catch (error) {
    throw new EngineFault(asIssue(error, 'runtime', 'world.invalid'))
  }
}

export type PolicyWorldOptions = Pick<
  WorldSessionOptions,
  'driver' | 'coLocate' | 'limits' | 'onPublished' | 'resume'
>

function checkPlacement(saved: Resume) {
  const invalid = () => fail('snapshot', ['resume'])
  if (!saved.images.length || saved.images.length > 16) invalid()
  const locations = new Map(saved.locations)
  if (locations.size !== saved.locations.length) invalid()
  const remaining = new Map(saved.worlds.map((world) => [world.id, world]))
  if (remaining.size !== saved.worlds.length) invalid()
  for (const [name, slot] of locations)
    if (
      !id.safeParse(name).success ||
      !Number.isInteger(slot) ||
      slot < 0 ||
      slot >= saved.images.length
    )
      invalid()
  for (const edge of saved.edges) {
    if (
      !sameData(remaining.get(edge.from.id), edge.from) ||
      !sameData(remaining.get(edge.to.id), edge.to) ||
      locations.get(edge.from.id) !== locations.get(edge.to.id)
    )
      invalid()
  }
  for (const [slot, image] of saved.images.entries()) {
    if (
      !sameData(image.roots, saved.images[0].roots) ||
      !sameData(
        image.connections,
        saved.edges.filter((edge) => locations.get(edge.from.id) === slot),
      )
    )
      invalid()
    for (const { handle } of image.worlds) {
      if (locations.get(handle.id) !== slot || !sameData(remaining.get(handle.id), handle)) invalid()
      remaining.delete(handle.id)
    }
  }
  if (remaining.size) invalid()
  return locations
}

// The policy host owns admission. Preparing a world reads the linked project
// and the checkpoint, but consumes neither a CPU lane nor a game command.
export function preparePolicyWorld(
  plan: Plan,
  options: PolicyWorldOptions = {},
  nextIds: readonly string[] = [],
) {
  try {
    const library = linked(plan)
    const permitted = ['driver', 'coLocate', 'limits', 'onPublished', 'resume']
    for (const key of Object.keys(options)) if (!permitted.includes(key)) fail('unsupported', [key])
    const { limits, coLocate, source, saved } = describeWorld(library, options, plan)
    const picked: PolicyWorldOptions = { driver: source.driver, onPublished: options.onPublished }
    const savedLocations = saved && checkPlacement(saved)
    const current = new Set(
      saved ? saved.worlds.map((world) => world.id) : Object.keys(plan.ir.instances),
    )
    const planned = new Set(z.array(id).parse(nextIds))
    if (planned.size !== nextIds.length) fail('duplicate', ['nextIds'])
    const routes = saved
      ? saved.edges.map((e) => [e.from.id, e.to.id])
      : plan.ir.routes.map((r) => [r.from.world.id, r.to.world.id])
    const components = groups([...current, ...planned], [...routes, ...coLocate])
    const active = components.filter((group) => group.some((key) => current.has(key)))
    const future = components.filter((group) => group.some((key) => planned.has(key)))
    const order = [...new Set([...active, ...future])]
    const count = Math.max(active.length, future.length)
    let unsupported: EngineIssue | undefined
    try {
      portable(library)
    } catch (error) {
      unsupported = asIssue(error)
    }

    const size = bytes(source)
    const commit = saved?.commit ?? 0
    const packet = bytes({ phase: 'install', baseCommit: commit, source })
    // Repartitioning duplicates only the common roots, array envelopes
    // and delimiters. Charge payloads once, and bound the new delimiters.
    const empty = saved
      ? encodeCheckpoint({ worlds: [], connections: [], roots: saved.images[0].roots }).size
      : 0
    const body = saved?.images.reduce((n, image) => n + encodeCheckpoint(image).size - empty + 2, 0) ?? 0
    const extra = saved ? bytes({ phase: 'attach', baseCommit: commit, image: null }) - bytes(null) : 0
    const knownHost =
      bytes([
        saved?.edges ?? [],
        saved?.diagnostics ?? [],
        order.flatMap((group) => group.map((key) => [key, 15])),
        saved?.drivers ?? [],
      ]) + (saved?.slots.reduce((n, [key, value]) => n + bytes(key) + bytes(value), 0) ?? 0)
    function cost(width: number) {
      if (!width) return 0
      const total = size * (width + 1) + knownHost + body + width * empty
      return packet > limits.installBytes || total + packet > limits.managedBytes ? Infinity : total
    }
    function transient(width: number) {
      return width ? 2 * (width * Math.max(packet, extra + empty) + body) : 0
    }

    async function install(
      lease?: CpuLease,
      placement: readonly number[] = [],
      weights?: readonly number[],
    ) {
      let owners: Owners | undefined
      try {
        const width = lease?.slots.length ?? 0
        if (lease && unsupported) throw new EngineFault(unsupported)
        if (
          lease &&
          (width > count ||
            placement.length !== order.length ||
            !placement.every((n) => Number.isSafeInteger(n) && n >= 0 && n < width))
        )
          fail('unsupported', ['placement'])
        const state = new State(library, width || 1, plan)
        const map = order.map((group, i) => {
          if (savedLocations && saved?.images.length === state.width) {
            const pinned = new Set(group.flatMap((key) => savedLocations.get(key) ?? []))
            if (pinned.size > 1) fail('snapshot', ['resume', 'locations'])
            if (pinned.size) return [...pinned][0]
          }
          return lease ? placement[i] : 0
        })
        state.place(components, order, map, weights)
        owners = new Owners(library, source, { ...limits }, lease, cost(width))
        if (saved) await restore(state, owners, saved, true)
        else await owners.install()
        owners.saveHost(metadataBytes(state))
        owners.installed()
        return stageWorld(state, owners, source, plan, picked, !!saved, map)
      } catch (error) {
        if (owners && !lease) await owners.close()
        await lease?.release()
        throw new EngineFault(asIssue(error, 'runtime', 'world.invalid'))
      }
    }
    return { groups: count, order: freeze(order), unsupported, cost, transient, install }
  } catch (error) {
    throw new EngineFault(asIssue(error, 'runtime', 'world.invalid'))
  }
}

// A group may fail after installation or after another world has started.
// Commands are never replayed and observers see nothing until the final fence.
function stageWorld(
  state: State,
  owners: Owners,
  source: Installation,
  plan: Plan,
  options: PolicyWorldOptions,
  resumed: boolean,
  placement: number[],
) {
  const live = new Session(
    owners,
    state,
    options,
    source,
    {
      requested: owners.lease ? 'parallel' : 'serial',
      reason: 'requested',
      sourcePath: [],
    },
    plan.ir,
    true,
  )
  let deferred: WorldOutput[] = []
  let phase: 'installed' | 'starting' | 'ready' | 'published' | 'closed' = 'installed'
  return {
    session: declarationSession(live),
    placement: Object.freeze(owners.lease ? placement : []),
    async start() {
      if (phase !== 'installed') fail('closed')
      phase = 'starting'
      if (!resumed) deferred = await live.startPlan(plan)
      phase = 'ready'
    },
    publish() {
      if (phase !== 'ready') fail('closed')
      phase = 'published'
      live.publish(deferred)
      deferred = []
    },
    close() {
      if (phase !== 'closed' && phase !== 'published') owners.preventReuse()
      phase = 'closed'
      deferred = []
      return live.close()
    },
  }
}
