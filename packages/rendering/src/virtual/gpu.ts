import type { Instance, RenderWorld } from '../scene/types'
import type { ViewReport } from '../host/types'
import type { GeometrySource, VirtualMesh } from './types'
import type { GeometryPolicy, GeometryStats } from './world'
import type { createPageCache } from './residency'

/** Immutable candidates, shared across views. The GPU alone chooses which slots own coverage. */
export type VirtualFrame = Readonly<{
  meshes: readonly VirtualMesh[]
  placements: readonly Instance[]
  rasterCandidates: ReadonlySet<string>
  pixels: number
  epoch: number
  raster: boolean
}>

export const partId = (instance: Instance, page: string) =>
  instance.mesh === page ? instance.id : 'vg/' + instance.id.length + '/' + instance.id + '/' + page

type Cache = ReturnType<typeof createPageCache>
type Reports = readonly Pick<ViewReport, 'metrics'>[]
const prefix = 'render.geometry.virtual.'
// A view can outlive a source. Do not reinterpret the previous stream's in-flight
// readback as priorities for a new directory of the same size.
let nextEpoch = 0

/** The only GPU to CPU traffic is a delayed, per-page priority vector and counters.
 * A late answer never decides what to draw, even when the camera teleports. */
export function gpuSession(source: GeometrySource, cache: Cache) {
  const assets = new Map(source.meshes.map((mesh) => [mesh.id, mesh]))
  const triangles = new Map(
    source.meshes.map((mesh) => [
      mesh.id,
      mesh.pages.reduce((n, p) => n + (p.children.length ? 0 : p.triangles), 0),
    ]),
  )
  const pageIds = source.meshes.flatMap((mesh) => mesh.pages.map((p) => p.id))
  let epoch = 0
  let demand = new Map<string, number>()
  let sample:
    | Pick<
        GeometryStats,
        | 'selectedTriangles'
        | 'fallbacks'
        | 'feedbackFrame'
        | 'visited'
        | 'rasterFrame'
        | 'rasterTriangles'
        | 'rasterPixels'
        | 'rasterTiles'
      >
    | undefined
  let last:
    | {
        input: RenderWorld
        frame: VirtualFrame
        residents: ReturnType<Cache['resident']>
        surfaces: GeometryPolicy['surfaces']
        instances: readonly Instance[]
        rootTriangles: number
        sourceTriangles: number
      }
    | undefined
  let priorPolicy: GeometryPolicy | undefined

  function reset() {
    epoch = nextEpoch = (nextEpoch + 1) >>> 0 || 1
    demand.clear()
    last = sample = undefined
  }

  function feedback(reports: Reports) {
    if (!last) return
    const next = new Map<string, number>()
    let accepted = false
    for (const { metrics: m } of reports) {
      if (m[prefix + 'epoch'] !== epoch) continue
      if (!accepted) {
        sample = {
          feedbackFrame: m[prefix + 'frame'],
          visited: m[prefix + 'visited'],
          selectedTriangles: m[prefix + 'selectedTriangles'],
          fallbacks: m[prefix + 'fallbacks'],
          rasterFrame: m[prefix + 'rasterCounts.frame'],
          rasterTriangles: m[prefix + 'rasterCounts.triangles'] ?? 0,
          rasterPixels: m[prefix + 'rasterCounts.pixels'] ?? 0,
          ...(m[prefix + 'rasterCounts.activeTiles'] !== undefined && {
            rasterTiles: {
              requested: m[prefix + 'rasterCounts.requestedTiles'],
              active: m[prefix + 'rasterCounts.activeTiles'],
              capacity: m[prefix + 'rasterCounts.capacity'],
              overflow: m[prefix + 'rasterCounts.overflow'] === 1,
            },
          }),
        }
      }
      accepted = true
      for (const [index, id] of pageIds.entries()) {
        const score = m[prefix + 'request.' + index]
        if (score > (next.get(id) ?? 0) && Number.isFinite(score)) next.set(id, score)
      }
    }
    if (accepted) demand = next
  }

  function prepare(world: RenderWorld, policy: GeometryPolicy) {
    if (
      priorPolicy?.pixels !== policy.pixels ||
      priorPolicy?.path !== policy.path ||
      priorPolicy?.bytes !== policy.bytes
    )
      reset()
    priorPolicy = policy
    cache.update(demand, policy.bytes)
    const residents = cache.resident()
    if (last?.input === world && last.residents === residents && last.surfaces === policy.surfaces)
      return last
    const placements: Instance[] = []
    const instances: Instance[] = []
    const rasterCandidates = new Set<string>()
    const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
    const byId = new Map(last?.instances.map((i) => [i.id, i]))
    const originals = new Map(last?.frame.placements.map((i) => [i.id, i]))
    let sourceTriangles = 0,
      rootTriangles = 0
    for (const instance of world.instances) {
      const asset = assets.get(instance.mesh)
      if (!asset) {
        instances.push(instance)
        continue
      }
      placements.push(instance)
      rootTriangles += cache.get(asset.id)!.indices.length / 3
      sourceTriangles += triangles.get(asset.id)!
      for (const page of asset.pages) {
        if (!cache.get(page.id)) continue
        const id = partId(instance, page.id)
        const surface = policy.surfaces?.get(page.id) ?? instance.surface
        const material = surfaces.get(surface)
        if (
          material?.program === 'standard' &&
          material.alphaCutoff === undefined &&
          !material.emissive?.some((v) => v !== 0)
        )
          rasterCandidates.add(id)
        const old = byId.get(id)
        instances.push(
          old && originals.get(instance.id) === instance && old.surface === surface
            ? old
            : { ...instance, id, mesh: page.id, surface },
        )
      }
    }
    const frame: VirtualFrame = {
      meshes: source.meshes,
      placements,
      rasterCandidates,
      epoch,
      pixels: policy.pixels ?? 2,
      raster: policy.path === 'hybrid',
    }
    return (last = {
      input: world,
      frame,
      instances,
      residents,
      surfaces: policy.surfaces,
      sourceTriangles,
      rootTriangles,
    })
  }

  function stats(): GeometryStats {
    return {
      ...cache.stats(),
      total: pageIds.length,
      sourceTriangles: last?.sourceTriangles ?? 0,
      path: last?.frame.raster ? 'hybrid' : 'gpu',
      epoch,
      feedbackFrame: -1,
      selectedTriangles: last?.rootTriangles ?? 0,
      fallbacks: 0,
      ...sample,
    }
  }
  return { prepare, feedback, stats, reset }
}
