import { fault } from '../ir/fault'
import type { Instance, Mesh, RenderWorld } from '../scene/types'
import { validateCamera } from '../scene/validate'
import { createPageCache } from './residency'
import { createPageSelector } from './selection'
import { gpuSession, partId } from './gpu'
import { pageDirectory } from './source'
import type { GeometrySource, GeometryView } from './types'

export type GeometryBudget = Readonly<{
  /** Encoded payload budget including proxies, completed groups and in-flight reservations. */
  bytes: number
  concurrency?: number
}>

export type GeometryPolicy = Readonly<{
  /** Supply 'gpu' or 'hybrid' with a matching compute geometry feature and feed back view reports. */
  path?: 'cpu' | 'gpu' | 'hybrid'
  /** Projected error in pixels. Zero requests all leaves, Infinity keeps only proxies. */
  pixels?: number
  /** Temporarily lower the payload budget without discarding the entire cache. */
  bytes?: number
  /** Optional per-page surface overrides, e.g. for inspecting a cut. */
  surfaces?: ReadonlyMap<string, string>
}>

export type VirtualGeometry = ReturnType<typeof createVirtualGeometry>
export type GeometryStats = ReturnType<ReturnType<typeof createPageCache>['stats']> & {
  total: number
  sourceTriangles: number
  selectedTriangles: number
  fallbacks: number
  path: 'cpu' | 'gpu' | 'hybrid'
  epoch?: number
  /** -1 until an accepted GPU answer arrives. Camera counters refer to the first view. */
  feedbackFrame?: number
  visited?: number
  /** Coverage counters use a separate asynchronous readback. */
  rasterFrame?: number
  rasterTriangles?: number
  rasterPixels?: number
  /** Same readback as rasterFrame. Active tiles account for 256 depth/owner pairs each. */
  rasterTiles?: Readonly<{ requested: number; active: number; capacity: number; overflow: boolean }>
}

function sameViews(a: readonly GeometryView[], b: readonly GeometryView[]) {
  return (
    a.length === b.length &&
    a.every(({ camera, size }, i) => {
      const other = b[i].camera
      return (
        size[0] === b[i].size[0] &&
        size[1] === b[i].size[1] &&
        camera.fov === other.fov &&
        camera.near === other.near &&
        camera.position.every((n, j) => n === other.position[j]) &&
        camera.rotation.every((n, j) => n === other.rotation[j])
      )
    })
  )
}

/** One session per world. Resolve once for the union of its views before publishing to the
 * renderer. The regular scene pack owns vertex/index storage and releases evicted ranges.
 * Both the visible and shadow draws consume exactly the same replacement groups. */
export function createVirtualGeometry(source: GeometrySource, budget: GeometryBudget) {
  const pages = pageDirectory(source.meshes)
  const roots = new Map(source.roots.map((mesh) => [mesh.id, mesh]))
  if (
    source.roots.length !== source.meshes.length ||
    source.meshes.some((m) => {
      const root = roots.get(m.id)
      return !root || root.indices.length !== pages.get(m.id)!.triangles * 3
    })
  )
    throw fault('geometryRoot', ['geometry'], 'Each virtual mesh needs its matching proxy.')
  const cache = createPageCache(source, { bytes: budget.bytes, concurrency: budget.concurrency ?? 4 })
  const gpu = gpuSession(source, cache)
  const select = createPageSelector(source.meshes)
  // An entire replacement must be drawable in the frame where its parent leaves the cut.
  const immediate = new WeakMap<Mesh, Mesh>()
  function prepared(mesh: Mesh) {
    let result = immediate.get(mesh)
    if (!result) {
      result = { ...mesh, upload: 'immediate' }
      immediate.set(mesh, result)
    }
    return result
  }
  let input: RenderWorld | undefined, output: RenderWorld | undefined
  let instances = new Map<string, { original: Instance; parts: Instance[] }>()
  let previous: readonly Mesh[] | undefined
  let cached:
    | { views: readonly GeometryView[]; policy: GeometryPolicy; selection: ReturnType<typeof select> }
    | undefined
  let closed = false
  const report = (world: RenderWorld, selection: ReturnType<typeof select>) => ({
    world,
    stats: {
      ...cache.stats(),
      path: 'cpu' as const,
      total: pages.size,
      fallbacks: selection.fallbacks,
      selectedTriangles: selection.selectedTriangles,
      sourceTriangles: selection.sourceTriangles,
    },
  })
  function resolve(
    world: RenderWorld,
    views: readonly GeometryView[],
    policy: GeometryPolicy = {},
  ): { world: RenderWorld; stats: GeometryStats } {
    if (closed) throw fault('geometryClosed', ['geometry'], 'This geometry session was disposed.')
    const pixels = policy.pixels ?? 2
    if (!(pixels >= 0) || !views.length)
      throw fault('geometryView', ['geometry'], 'Expected a nonnegative error and at least one view.')
    for (const view of views) {
      validateCamera(view.camera)
      if (!view.size.every((n) => Number.isFinite(n) && n > 0))
        throw fault('geometryView', ['geometry'], 'Views need a positive size.')
    }
    if (input !== world) {
      for (const mesh of world.meshes)
        if (pages.has(mesh.id) && roots.get(mesh.id) !== mesh)
          throw fault(
            'geometryConflict',
            ['meshes', mesh.id],
            'A world mesh collides with a virtual page.',
          )
      for (const instance of world.instances)
        if (pages.has(instance.mesh) && !roots.has(instance.mesh))
          throw fault('geometryConflict', ['instances', instance.id], 'Instances must reference a root.')
      // Reserve generated ids even before the corresponding children are loaded.
      // Otherwise an ordinary slot with that name could be mistaken for a resident page.
      const reserved = new Set(world.instances.filter((i) => i.id.startsWith('vg/')).map((i) => i.id))
      if (reserved.size) {
        const assets = new Map(source.meshes.map((mesh) => [mesh.id, mesh]))
        for (const instance of world.instances) {
          for (const page of assets.get(instance.mesh)?.pages ?? []) {
            if (page.id !== instance.mesh && reserved.has(partId(instance, page.id)))
              throw fault(
                'geometryConflict',
                ['instances', instance.id],
                'A generated page id collides with an existing instance.',
              )
          }
        }
      }
      for (const row of world.deformations?.instances ?? [])
        if (world.instances.some((i) => i.id === row.instance && roots.has(i.mesh)))
          throw fault(
            'geometryDeformation',
            ['instances', row.instance],
            'Virtual geometry supports rigid instances only.',
          )
    }
    if (policy.path === 'gpu' || policy.path === 'hybrid') {
      const next = gpu.prepare(world, policy)
      if (!output || output.virtualGeometry !== next.frame) {
        input = world
        cached = undefined
        previous = undefined
        instances.clear()
        output = {
          ...world,
          virtualGeometry: next.frame,
          revision: Math.max(world.revision, output?.revision ?? 0) + 1,
          instances: next.instances,
          meshes: [...world.meshes.filter((m) => !roots.has(m.id)), ...next.residents.map(prepared)],
        }
      }
      return { world: output, stats: gpu.stats() }
    }
    if (output?.virtualGeometry) gpu.reset()
    const evaluate = () => select(world.instances, views, (id) => cache.get(id), pixels)
    const before = cache.resident()
    // The view can be stationary while weather and lighting keep advancing. Keep retry
    // ticks alive, but do not visit every instance again until a group actually arrives.
    if (
      cached &&
      input === world &&
      output &&
      before === previous &&
      cached.policy.pixels === policy.pixels &&
      cached.policy.bytes === policy.bytes &&
      cached.policy.surfaces === policy.surfaces &&
      sameViews(cached.views, views)
    ) {
      cache.update(cached.selection.demand, policy.bytes)
      return report(output, cached.selection)
    }
    let selection = evaluate()
    cache.update(selection.demand, policy.bytes)
    const resident = cache.resident()
    // A priority change can evict a lower-ranked group in this very update.
    if (resident !== before) selection = evaluate()
    cached = { views, policy, selection }
    let changed = input !== world || previous !== resident
    const next = new Map<string, { original: Instance; parts: Instance[] }>()
    for (const original of world.instances) {
      const cut = selection.cuts.get(original.id)
      if (!cut) continue
      const known = instances.get(original.id)
      const surface = (id: string) => policy.surfaces?.get(id) ?? original.surface
      if (
        known?.original === original &&
        known.parts.length === cut.length &&
        cut.every((id, i) => known.parts[i].mesh === id && known.parts[i].surface === surface(id))
      ) {
        next.set(original.id, known)
        continue
      }
      changed = true
      const parts = cut.map((mesh) => {
        const material = surface(mesh)
        if (mesh === original.mesh && material === original.surface) return original
        return {
          ...original,
          mesh,
          surface: material,
          id: partId(original, mesh),
        }
      })
      next.set(original.id, { original, parts })
    }
    if (changed || !output) {
      instances = next
      previous = resident
      input = world
      output = {
        ...world,
        revision: Math.max(world.revision, output?.revision ?? 0) + 1,
        meshes: [...world.meshes.filter((m) => !roots.has(m.id)), ...resident.map(prepared)],
        instances: world.instances.flatMap((item) => next.get(item.id)?.parts ?? item),
      }
    }
    return report(output, selection)
  }
  return {
    resolve,
    feedback: gpu.feedback,
    clear() {
      gpu.reset()
      cached = undefined
      cache.clear()
    },
    dispose() {
      if (closed) return
      closed = true
      gpu.reset()
      cache.dispose()
      instances.clear()
      cached = undefined
      input = output = previous = undefined
    },
  }
}
