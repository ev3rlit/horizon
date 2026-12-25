import { z } from 'zod'
import { pool, type ResourceLease } from '../context/resources.js'
import { freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { EngineFault, asIssue, issue, type EngineIssue } from '../result.js'
import type { WorldHandle, WorldInspection } from './runtime.js'

export const viewSchema = z.strictObject({
  id,
  camera: id,
  target: z.enum(['display', 'texture']),
  assets: z.array(id).max(1024),
})
export type ViewSpec = z.infer<typeof viewSchema>
export type WorldView = Readonly<{
  id: string
  world: WorldHandle
  camera: string
  target: ViewSpec['target']
}>
export type WorldHost<T> = {
  now?: () => number
  load?(id: string, signal: AbortSignal): Promise<ResourceLease<T>>
}
export type ViewSurface = {
  draw(frame: WorldInspection): void
  dispose(): void
}
export type MountView<T> = (assets: ReadonlyMap<string, T>, view: WorldView) => ViewSurface

type Entry<T> = {
  view: WorldView
  abort: AbortController
  leases: ResourceLease<T>[]
  surface?: ViewSurface
}
function fault(code: string, world: WorldHandle, view: string): never {
  throw new EngineFault(issue('world.' + code, { phase: 'effect', context: { ...world, view } }))
}

function viewIssue(view: WorldView, error: unknown, code: string, committed: boolean) {
  const problem = asIssue(error, 'effect', 'world.' + code)
  return issue(problem.code, {
    ...problem,
    context: { ...problem.context, ...view.world, view: view.id, committed },
  })
}

/** The renderer is a consumer of committed data. A view only owns its surface
 * and leases. No device, asset or callback enters a saved simulation. */
export class Views<T> {
  private readonly assets: ReturnType<typeof pool<T>>
  private entries = new Map<WorldView, Entry<T>>()
  constructor(
    host: WorldHost<T>,
    private report: (problem: EngineIssue) => void,
  ) {
    this.assets = pool<T>({
      load: (_, name, signal) => {
        if (!host.load) throw new EngineFault(issue('world.loader', { phase: 'effect' }))
        return host.load(name, signal)
      },
      onError: report,
    })
  }
  stats() {
    const { references, resources } = this.assets.stats()
    return { views: this.entries.size, references, resources }
  }
  async open(world: WorldHandle, allow: readonly string[], spec: ViewSpec, mount: MountView<T>) {
    const { id, camera, target, assets } = viewSchema.parse(spec)
    if (assets.some((key) => !allow.includes(key)) || new Set(assets).size !== assets.length)
      fault('asset', world, id)
    for (const existing of this.entries.keys()) {
      if (existing.world === world && existing.id === id) fault('duplicate', world, id)
    }
    const view = Object.freeze({ world, id, camera, target })
    const entry: Entry<T> = { view, abort: new AbortController(), leases: [] }
    this.entries.set(view, entry)
    const { signal } = entry.abort
    try {
      const values = new Map<string, T>()
      for (const name of assets) {
        const lease = await this.assets.acquire({ key: 'world.asset' }, name, signal)
        if (signal.aborted) {
          lease.release()
          fault('stale', world, id)
        }
        entry.leases.push(lease)
        values.set(name, lease.value)
      }
      const surface = mount(values, view)
      if (signal.aborted) {
        surface.dispose()
        fault('stale', world, id)
      }
      entry.surface = surface
      return view
    } catch (error) {
      this.drop(entry)
      throw new EngineFault(viewIssue(view, error, 'viewMount', false))
    }
  }
  private drop(entry: Entry<T>) {
    if (!this.entries.delete(entry.view)) return
    entry.abort.abort()
    try {
      entry.surface?.dispose()
    } catch (error) {
      this.report(viewIssue(entry.view, error, 'viewDispose', true))
    } finally {
      for (const lease of entry.leases.reverse()) lease.release()
    }
  }
  detach(world: WorldHandle) {
    for (const entry of this.entries.values()) if (entry.view.world === world) this.drop(entry)
  }
  close(view: WorldView) {
    this.drop(this.entries.get(view) ?? fault('stale', view.world, view.id))
  }
  draw(view: WorldView, frame: WorldInspection) {
    const surface = this.entries.get(view)?.surface ?? fault('stale', view.world, view.id)
    try {
      surface.draw(freeze(frame))
    } catch (error) {
      const problem = viewIssue(view, error, 'viewDraw', true)
      this.report(problem)
      throw new EngineFault(problem)
    }
  }
}
