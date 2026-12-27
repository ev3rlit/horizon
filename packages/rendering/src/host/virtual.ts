import { standardMaterial } from '../features/material/define'
import { canonical } from '../ir/data'
import type { Material, Plan } from '../ir/types'
import { partId, type VirtualFrame } from '../virtual/gpu'
import { packGeometryHierarchy, readGeometryFeedback } from '../virtual/hierarchy'
import type { ScenePack } from '../scene/pack'
import type { Instance } from '../scene/types'
import type { HostContext, HostModule } from './types'

// The resolve shader implements precisely the built-in opaque surface. A document is free
// to reuse its id for another material, or displace vertices before hardware rasterization.
const interfaceOf = (material: Material) =>
  canonical({
    ...material,
    description: undefined,
    modules: material.modules.map((m) => ({ ...m, description: undefined })),
  })
const opaque = interfaceOf(standardMaterial())
const compatible = new WeakMap<Plan, boolean>()
function rasterSupported(plan: Plan) {
  const known = compatible.get(plan)
  if (known !== undefined) return known
  const material = plan.document.materials.find((m) => m.id === 'standard')
  const supported =
    !!material &&
    interfaceOf(material) === opaque &&
    !plan.modules.some((m) => m.fills === 'material.offset')
  compatible.set(plan, supported)
  return supported
}

type Layout = ReturnType<typeof packGeometryHierarchy>
type Mapping = {
  revision: number
  world: string
  source?: VirtualFrame
  instances: readonly Instance[]
  slots: Uint32Array
  data: Layout
}
export type HierarchyState = {
  mapping?: Mapping
  uploaded?: {
    layout: Layout
    nodes: number | null
    ranges: number | null
    source?: VirtualFrame
    projection: readonly number[]
  }
}

/** Transform, material and lighting revisions leave the page tree alone. The camera and
 * threshold are uniforms. Only the directory and the ordered mesh placements determine shape. */
export function sameHierarchy(a?: VirtualFrame, b?: VirtualFrame) {
  return (
    a === b ||
    !!(
      a &&
      b &&
      a.meshes === b.meshes &&
      a.placements.length === b.placements.length &&
      a.placements.every(
        (item, i) => item.id === b.placements[i].id && item.mesh === b.placements[i].mesh,
      )
    )
  )
}

const projection = (context: HostContext) => [
  ...context.camera.position,
  ...context.camera.rotation,
  context.camera.fov,
  context.camera.near,
  context.renderSize[1],
  context.outputSize[0] / context.outputSize[1],
]

/** ScenePack owns the stable per-world slot numbers. Buffer uploads and feedback are per view. */
export function hierarchyHost(
  packOf: (context: HostContext) => ScenePack,
  stateOf: (context: HostContext) => HierarchyState,
) {
  function layout(context: HostContext) {
    const state = stateOf(context)
    const { virtualGeometry: source, instances, revision, id: world } = context.world
    const current = state.mapping
    if (
      current &&
      current.source === source &&
      current.instances === instances &&
      current.revision === revision &&
      current.world === world
    )
      return current.data
    const pack = packOf(context)
    // A shared world can change while this view sleeps. Even a restored list of identical
    // candidate ids must not reuse a mapping when another view recycled one of its slots.
    if (
      current &&
      sameHierarchy(current.source, source) &&
      current.instances.length === instances.length &&
      instances.every(
        ({ id }, i) => current.instances[i].id === id && pack.slotOf(id) === current.slots[i],
      )
    ) {
      current.revision = revision
      current.world = world
      current.source = source
      current.instances = instances
      return current.data
    }
    const data = packGeometryHierarchy(
      source?.meshes ?? [],
      source?.placements ?? [],
      (instance, page) => pack.slotOf(partId(instance, page.id)),
    )
    const slots = Uint32Array.from(instances, ({ id }) => pack.slotOf(id)!)
    state.mapping = { revision, world, source, instances, slots, data }
    return data
  }

  /** Compare against the last accepted frame, independent of the order inputs are requested.
   * A camera or transform can change a caster's cut without changing the hierarchy buffers. */
  function changedCut(context: HostContext) {
    const source = context.world.virtualGeometry
    if (!source) return false
    const saved = stateOf(context).uploaded
    if (
      !context.historyValid ||
      !saved?.source ||
      source.pixels !== saved.source.pixels ||
      saved.layout !== layout(context)
    )
      return true
    // Forced cuts are independent of projection. Ordinary caster tracking still handles motion.
    if (source.pixels === 0 || source.pixels === Infinity) return false
    const placements = saved.source.placements
    return (
      (source.placements !== placements &&
        source.placements.some((item, i) => item !== placements[i])) ||
      projection(context).some((v, i) => v !== saved.projection[i])
    )
  }

  const dimensions: NonNullable<HostModule['inputs']> = {
    'geometry.virtual.nodeCount': (ctx) => Math.max(1, layout(ctx).nodeCount),
    'geometry.virtual.instanceCount': (ctx) => Math.max(1, layout(ctx).instanceCount),
    'geometry.virtual.workgroups': (ctx) => Math.max(1, Math.ceil(layout(ctx).instanceCount / 64)),
    'geometry.virtual.feedbackWords': (ctx) => layout(ctx).feedbackWords,
  }
  const inputs: NonNullable<HostModule['inputs']> = {
    'geometry.virtual.epoch': (ctx) => ctx.world.virtualGeometry?.epoch ?? 0,
    'geometry.virtual.pixels': (ctx) => {
      const pixels = ctx.world.virtualGeometry?.pixels ?? Infinity
      return pixels === Infinity ? -1 : pixels
    },
    'virtual.rasterEnabled': (ctx) =>
      Number(
        ctx.plan.work?.policy.mode !== 'reference' &&
          ctx.plan.work?.policy.force?.route !== 'hardware' &&
          tileCapacity(ctx) > 0 &&
          !!ctx.world.virtualGeometry?.raster &&
          rasterSupported(ctx.plan),
      ),
    'virtual.width': (ctx) => ctx.renderSize[0],
    'virtual.height': (ctx) => ctx.renderSize[1],
    'virtual.pixels': (ctx) => ctx.renderSize[0] * ctx.renderSize[1],
    'virtual.tileCount': (ctx) => tileCount(ctx.renderSize),
    'virtual.tileCapacity': (ctx) => Math.max(1, tileCapacity(ctx)),
    'virtual.tilePixels': (ctx) => Math.max(1, tileCapacity(ctx)) * 256,
  }
  const operations: HostModule['operations'] = {
    'scene.uploadHierarchy': (ctx) => {
      const state = stateOf(ctx)
      const data = layout(ctx)
      const nodes = ctx.generation('geometry.virtual.nodes')
      const ranges = ctx.generation('geometry.virtual.ranges')
      const previous = state.uploaded
      if (previous?.layout !== data || previous.nodes !== nodes || previous.ranges !== ranges) {
        ctx.writeBuffer('geometry.virtual.nodes', 0, data.nodes)
        ctx.writeBuffer('geometry.virtual.ranges', 0, data.ranges)
      }
      const pose = projection(ctx)
      const source = ctx.world.virtualGeometry
      ctx.afterSubmit(() => {
        state.uploaded = { layout: data, nodes, ranges, projection: pose, source }
      })
    },
    'scene.geometryFeedback': (ctx) => {
      const found = ctx.readback('geometry.virtual.feedback')
      const source = ctx.world.virtualGeometry
      if (!found || !source || !(found.pixels.data instanceof Uint32Array)) return
      const { pages } = layout(ctx)
      const data = readGeometryFeedback(found.pixels.data, pages, source.epoch)
      if (!data) return
      const prefix = 'render.geometry.virtual.'
      ctx.measure(prefix + 'frame', found.frame)
      ctx.measure(prefix + 'epoch', source.epoch)
      ctx.measure(prefix + 'visited', data.visited)
      ctx.measure(prefix + 'fallbacks', data.fallbacks)
      ctx.measure(prefix + 'selectedTriangles', data.selectedTriangles)
      for (const [index, page] of pages.entries()) {
        const score = data.demand.get(page.id)
        if (score !== undefined) ctx.measure(prefix + 'request.' + index, score)
      }
    },
  }
  return { inputs, dimensions, operations, changedCut }
}

const tileCount = ([w, h]: readonly number[]) => Math.ceil(w / 16) * Math.ceil(h / 16)

function tileCapacity(ctx: HostContext) {
  const tiles = tileCount(ctx.renderSize)
  const allowed = ctx.plan.work?.policy.limits?.workBytes ?? Infinity
  return Math.max(
    0,
    Math.min(Math.max(1, Math.floor(tiles / 2)), Math.floor((allowed - tiles * 16 - 16) / 2048)),
  )
}
