import type { Device } from '../device/types'
import { createRetention } from './deformation-retention'
import { attempt, type Result } from '../engine'
import type { RenderWorld } from '../scene/types'
import { asFault, fault } from '../ir/fault'
import { joinModules } from './inputs'
import { createPipelineCache } from './pipelines'
import { createPlaceholders } from './placeholders'
import { sceneHost } from './scene'
import { createSharedStates } from './shared'
import { createStoragePool } from './storage'
import type { Renderer, RendererOptions } from './types'
import { createUploads } from './uploads'
import { createView, type Core, type View, type ViewHost, type WorldEntry } from './view'

// Timers belong to the device. A replacement renderer must not reuse an earlier
// submission number, even while the previous renderer still has work in flight.
const deviceFrames = new WeakMap<Device, number>()

const createCore = (
  device: Device,
  limits?: RendererOptions['deformationRetention'],
  vertices?: RendererOptions['sharedVertices'],
  generation = 1,
  residency?: RendererOptions['residency'],
): Core => ({
  retention: limits && createRetention(device, limits),
  device,
  generation,
  pool: createStoragePool(device, vertices, generation),
  pipelines: createPipelineCache(device),
  uploads: createUploads(device, residency),
  placeholders: createPlaceholders(device),
  shared: createSharedStates(),
})

/** Creates a renderer, which draws any number of views on one device. Views share pipelines,
 * worlds and everything a document declares for a world or for all views. The renderer never
 * disposes a device, because the caller made it. */
export function createRenderer(options: RendererOptions): Renderer {
  const { modules = [sceneHost()], uploadBudget = 16 * 1024 * 1024, recover } = options
  if (!(uploadBudget > 0))
    throw fault('outOfRange', ['uploadBudget'], 'The upload budget must be above 0 bytes.', {
      uploadBudget: String(uploadBudget),
    })
  const joined = joinModules(modules)
  const shared = joined.far?.far?.residency
  if (shared && options.residency && shared !== options.residency)
    throw fault('farOwnership', ['residency'], 'A renderer must use one upload owner.')
  let residency = shared ?? options.residency
  const views = new Map<string, View>()
  const worlds = new Map<string, WorldEntry>()
  /** Device frames that no measurement has arrived for. */
  const unmeasured = new Map<number, Readonly<{ view: View; frame: number }>>()
  const retention = options.deformationRetention && { ...options.deformationRetention }
  const vertices = options.sharedVertices && { ...options.sharedVertices }
  if (
    vertices &&
    (typeof vertices.scope !== 'string' ||
      !vertices.scope ||
      typeof vertices.quality !== 'string' ||
      !vertices.quality)
  )
    throw fault('sharedVertices', [], 'A shared vertex stream needs a scope and quality.')
  if (
    vertices?.maxBytes !== undefined &&
    (!Number.isSafeInteger(vertices.maxBytes) || vertices.maxBytes < 0)
  )
    throw fault('outOfRange', ['sharedVertices', 'maxBytes'], 'Invalid vertex budget.')
  let core = createCore(options.device, retention, vertices, 1, residency)
  let disposed = false
  /** Set while the device is gone. */
  let gone: { recovery: Promise<void>; failure: unknown } | null = null

  function assertOpen() {
    if (disposed) throw fault('disposed', [], 'The renderer was disposed.')
  }
  function watch(watched: Core) {
    void watched.device.lost.then((reason) => lost(watched, reason))
  }
  function lost(from: Core, reason: string) {
    if (disposed || from !== core || gone) return
    const failure = fault('deviceLost', [], `The graphics device is gone: ${reason}`, { reason })
    joined.far?.far?.lost()
    if (!shared) residency?.lose()
    for (const view of views.values()) view.forget()
    for (const world of worlds.values()) world.states = new Map()
    unmeasured.clear()
    if (!recover) {
      gone = { recovery: Promise.reject(failure), failure }
      gone.recovery.catch(() => {})
      return
    }
    const state = { recovery: Promise.resolve(), failure: null as unknown }
    gone = state
    state.recovery = (async () => {
      try {
        const device = await recover(reason)
        if (disposed) return
        if (!shared && options.recoverResidency) residency = options.recoverResidency(device)
        core = createCore(device, retention, vertices, core.generation + 1, residency)
        gone = null
        watch(core)
        for (const view of views.values()) view.revive()
      } catch (error) {
        state.failure = asFault(error, 'deviceLost')
        throw state.failure
      }
    })()
    state.recovery.catch(() => {})
  }

  const host: ViewHost = {
    execution: options.execution,
    modules: joined,
    uploadBudget,
    core: () => core,
    ready() {
      if (!gone) return core
      if (gone.failure) throw gone.failure
      return null
    },
    recovered: () => gone?.recovery ?? Promise.resolve(),
    lost,
    enterWorld(world: RenderWorld, view) {
      const entry = worlds.get(world.id) ?? { world, states: new Map(), views: new Set() }
      entry.views.add(view)
      worlds.set(world.id, entry)
      return entry
    },
    leaveWorld(id, view) {
      const entry = worlds.get(id)
      if (entry?.views.delete(view) && !entry.views.size) worlds.delete(id)
    },
    nextFrame(view, frame) {
      const number = (deviceFrames.get(core.device) ?? 0) + 1
      deviceFrames.set(core.device, number)
      if (frame >= 0) unmeasured.set(number, { view, frame })
      // A device without a timer may skip frames, and nobody asks for old ones.
      if (unmeasured.size > 64) unmeasured.delete(unmeasured.keys().next().value!)
      return number
    },
    collectTimings() {
      const timing = core.device.timing()
      const found = timing && unmeasured.get(timing.frame)
      if (!found) return
      found.view.measured({
        ...timing,
        frame: found.frame,
        submission: timing.frame,
        deviceGeneration: core.generation,
      })
      unmeasured.delete(timing.frame)
    },
    closed(view) {
      if (views.get(view.id) === view) {
        joined.far?.far?.forget(view.id)
        views.delete(view.id)
      }
    },
  }
  watch(core)

  return {
    get device() {
      return core.device
    },
    async view(wanted) {
      assertOpen()
      if (!wanted.id) throw fault('missingId', ['views', 'id'], 'A view needs an id.')
      if (views.has(wanted.id))
        throw fault('duplicateId', ['views', wanted.id], 'The renderer has a view with this id.', {
          id: wanted.id,
        })
      const view = createView(wanted, host)
      views.set(wanted.id, view)
      try {
        await view.build()
      } catch (error) {
        view.dispose()
        throw asFault(error, 'view')
      }
      assertOpen()
      return view
    },
    dispose() {
      if (disposed) return
      for (const view of [...views.values()]) view.dispose()
      disposed = true
      core.placeholders.release()
      core.pipelines.clear()
      core.pool.clear()
      worlds.clear()
    },
  }
}

/** Creates a renderer like `createRenderer`, but returns problems with its options. */
export const createRendererResult = (options: RendererOptions): Result<Renderer> =>
  attempt(() => createRenderer(options), 'validation', 'render.renderer')
