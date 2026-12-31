import { tileGrid } from '../features/common/tiles'
import { instanceLayout } from '../scene/changes'
import { hierarchyHost, sameHierarchy, type HierarchyState } from './virtual'
import { deformationPlan, uploadDeformations, type DeformationHistory } from '../scene/deformation'
import { fault } from '../ir/fault'
import type { Id, Plan } from '../ir/types'
import { pixelHeight, cameraPlanes, defaultExposure, exposureOf, exposureValue } from '../scene/camera'
import { sceneBuffers, sceneData, type SceneBufferName } from '../scene/layout'
import { normalize, scaleVector, splitPosition } from '../scene/math'
import {
  createLodState,
  countCulling,
  cullInstances,
  listImpostors,
  selectLevels,
  solidLevels,
  type CullOptions,
  type Eye,
  type LodOptions,
  type LodState,
} from '../scene/cull'
import { createScenePack, sunOf, type ScenePack, type TextureArrayName } from '../scene/pack'
import type { RenderWorld } from '../scene/types'
import { probeValues, shadowOf, type ProbeValues } from './context'
import type { HostContext, HostModule, InputValue } from './types'

/** Angular radius of the sun as seen from the earth, rad. */
const sunRadius = 0.004654
/** Weather and ground of a world that states none. A world may add any other input. */
export const environmentDefaults: Readonly<Record<Id, InputValue>> = {
  /** m/s */
  'weather.wind': [0, 0, 0],
  /** Intensities from 0 to 1. */
  'weather.rain': 0,
  'weather.snow': 0,
  'weather.hail': 0,
  'weather.humidity': 0.5,
  'weather.cloudCoverage': 0,
  /** degrees Celsius */
  'weather.temperature': 15,
  'environment.moisture': 0,
  'environment.wetness': 0,
  'environment.snow': 0,
  'environment.temperature': 15,
}

/** The packed scene of the world in a context, brought up to date for its frame. */
function packOf(context: HostContext): ScenePack {
  const pack = context.state('world', createScenePack)
  pack.sync(context.world, viewOf(context), context.frame)
  return pack
}

/** Memoize only the last successful validation in this view. A fresh pack's
 * counts and ranges depend on the geometry entries and the number of lights
 * other than the sun. The light values themselves are always read afresh. */
export function createSceneProbe() {
  const keys = ['meshes', 'textures', 'surfaces', 'instances'] as const
  type Shape = {
    id: string
    lights: number
    entries: (readonly object[])[]
    layout?: object
    virtual: RenderWorld['virtualGeometry']
  }
  let previous: { shape: Shape; plan: Plan; values: ProbeValues } | undefined
  return (world: RenderWorld, plan: Plan, check: (values: ProbeValues) => void) => {
    const sun = sunOf(world)
    const lights = world.lights.reduce((count, light) => count + Number(light !== sun), 0)
    const shape = previous?.shape
    // Compare each entry: replacing one item in a reused array must invalidate it.
    const same =
      shape &&
      previous?.plan === plan &&
      shape.id === world.id &&
      lights === shape.lights &&
      sameHierarchy(shape.virtual, world.virtualGeometry) &&
      keys.every((key, i) => {
        if (key === 'instances' && shape.layout && shape.layout === instanceLayout(world.instances))
          return true
        const entries = shape.entries[i]
        return entries.length === world[key].length && entries.every((item, j) => world[key][j] === item)
      })
    const values: ProbeValues = new Map(same ? previous?.values : undefined)
    check(values)
    previous = values.size
      ? {
          plan,
          values,
          shape: same
            ? shape
            : {
                id: world.id,
                lights,
                virtual: world.virtualGeometry,
                layout: instanceLayout(world.instances),
                entries: keys.map((key) => world[key].slice()),
              },
        }
      : undefined
  }
}

// Only these explicit readers can reuse a probe result. Custom modules and
// all real frame operations still run with their own context and module state.
function packed(
  context: HostContext & { [probeValues]?: ProbeValues },
  id: Id,
  read: (pack: ScenePack) => InputValue,
) {
  const memo = context[probeValues]
  if (!memo) return read(packOf(context))
  const known = memo.get(id)
  if (known !== undefined) return typeof known === 'number' ? known : known.slice()
  const value = read(packOf(context))
  memo.set(id, typeof value === 'number' ? value : value.slice())
  return value
}
/** What a view remembers about the scene. */
type ViewState = {
  hierarchy?: HierarchyState
  history?: DeformationHistory
  lod: LodState | null
  /** Levels that are on the GPU, and the storage they went to. */
  sent: Readonly<{ selection: Uint32Array; generation: number | null }> | null
}
const viewOf = (context: HostContext): ViewState =>
  context.state('view', (): ViewState => ({ lod: null, sent: null }))
const eyeOf = (context: HostContext): Eye => {
  const { cell, local } = splitPosition(context.camera.position)
  return {
    cell,
    origin: local,
    pixelAngle: pixelHeight(context.camera, context.renderSize[1]),
    orthographic: context.camera.projection === 'orthographic',
    delta: context.delta,
    historyValid: context.historyValid,
  }
}

/** Chooses the level of every instance and writes what changed to the one buffer of the pass. */
function runSelectLevels(context: HostContext) {
  const { pass, uniforms } = context.running!
  const pack = packOf(context)
  const state = viewOf(context)
  state.lod ??= createLodState()
  selectLevels(pack, eyeOf(context), uniforms as unknown as LodOptions, state.lod)
  const { selection } = state.lod
  const target = pass.writes![0].resource
  const generation = context.generation(target)
  const known = state.sent?.generation === generation ? state.sent.selection : null
  const count = pack.count('instances')
  let first = 0
  let end = count
  if (known) {
    while (first < end && selection[first] === known[first]) first++
    while (end > first && selection[end - 1] === known[end - 1]) end--
  }
  if (end > first) context.writeBuffer(target, first * 4, selection.subarray(first, end))
  state.sent = { selection: selection.slice(), generation }
}
/** Lists the instances that the planes of the pass let through, in the buffers that its writes call
 * `visible`, `ranges` and `draws`. */
function runCull(context: HostContext) {
  const { pass, uniforms } = context.running!
  const live = packOf(context)
  const pack = pass.id.startsWith('shadow.update') ? (shadowOf(context)?.cull?.(live) ?? live) : live
  const { lod } = viewOf(context)
  const levels = uniforms.camera_levels === 2 && lod ? solidLevels(pack, lod) : lod
  const list = cullInstances(
    pack,
    eyeOf(context),
    uniforms as unknown as CullOptions,
    uniforms.camera_levels ? levels : null,
  )
  const send = (as: string, data: Uint32Array) => {
    const target = pass.writes!.find((item) => item.as === as)!.resource
    if (data.length) context.writeBuffer(target, 0, data)
  }
  send('visible', list.visible.subarray(0, list.length))
  send('ranges', list.ranges)
  send('draws', list.draws)
  const writes = (as: string) => pass.writes!.some((item) => item.as === as)
  if (lod && writes('impostors')) {
    const impostors = listImpostors(pack, list.inside, lod)
    send('impostors', impostors)
    send('impostorDraws', Uint32Array.of(6, impostors.length, 0, 0))
  }
  if (lod && writes('counters')) {
    const counters = countCulling(pack, list.inside, lod)
    send('counters', counters)
    const target = pass.writes!.find((item) => item.as === 'counters')!.resource
    measureCounters(context, target, counters)
  }
}
/** Adds each field of a buffer with one element to the metrics of the frame. */
function measureCounters(context: HostContext, id: string, words: ArrayLike<number>) {
  const resource = context.resource(id)
  if (resource.kind === 'buffer')
    resource.fields.forEach(({ name }, i) => context.measure(`render.${id}.${name}`, words[i]))
}
/** Reports counters that a compute pass made some frames ago and a readback pass delivered. */
function runMeasure(context: HostContext) {
  for (const { resource } of context.running!.pass.reads ?? []) {
    const found = context.readback(resource)
    if (found) {
      measureCounters(context, resource, found.pixels.data)
      if (resource === 'geometry.virtual.rasterCounts' || resource === 'lighting.tileDraw')
        context.measure('render.' + resource + '.frame', found.frame)
    }
  }
}
/** Writes one record per batch that draws the pictures of its impostors, `views` of each. */
function runImpostorDraws(context: HostContext) {
  const { pass, uniforms } = context.running!
  const pack = packOf(context)
  const [batches, pictures, source] = (['batches', 'impostors', 'draws'] as const).map((name) =>
    pack.table(name),
  )
  const draws = new Uint32Array(batches.count() * 5)
  const count = Math.min(pictures.count(), Number(uniforms.capacity))
  for (let i = 0; i < count; i++) {
    const [batch] = pictures.read(i, 'batch')
    draws[batch * 5] = source.read(batch, 'indexCount')[0]
    draws[batch * 5 + 1] += Number(uniforms.views)
    draws[batch * 5 + 2] = source.read(batch, 'firstIndex')[0]
  }
  if (draws.length) context.writeBuffer(pass.writes![0].resource, 0, draws)
}
const workgroup = 256
const sun = (context: HostContext) => sunOf(context.world)

/** Offers the world to documents. It supplies the inputs `time.*`, `camera.*`, `sun.*`,
 * `scene.*` and the environment, the draw ranges `<set>.<material>.first` and `.count`, and the
 * operations `scene.upload`, which fills the resources of `sceneData()`, `scene.selectLevels` and
 * `scene.cull`, which choose what a view draws on devices without compute. */
export function sceneHost(): HostModule {
  const hierarchyState = (ctx: HostContext) => (viewOf(ctx).hierarchy ??= {})
  const virtual = hierarchyHost(packOf, hierarchyState)
  const counts = (Object.keys(sceneBuffers) as SceneBufferName[]).flatMap((name) => {
    const { id } = sceneBuffers[name]
    const capacity = (context: HostContext) =>
      packed(context, id + '.capacity', (pack) => pack.capacity(name)) as number
    const count = (context: HostContext) =>
      packed(context, id + '.count', (pack) => pack.count(name)) as number
    return [
      [id + '.capacity', capacity],
      [id + '.count', count],
      /** Groups of 256 threads that reach every element in use, and every element there is. */
      [id + '.workgroups', (context: HostContext) => Math.ceil(count(context) / workgroup)],
      [id + '.workgroupCapacity', (context: HostContext) => Math.ceil(capacity(context) / workgroup)],
    ] as const
  })
  const textures = (['scene.colorTextures', 'scene.dataTextures'] satisfies TextureArrayName[]).map(
    (id) =>
      [
        id,
        (context: HostContext) => {
          const { limits } = context.device.capabilities
          const resource = context.resource(id)
          const declared =
            resource.kind === 'texture' && resource.size.kind === 'fixed' ? resource.size : null
          return packOf(context).textureSize(id, {
            size: Math.min(
              limits.textureSize,
              declared?.width ?? Infinity,
              declared?.height ?? Infinity,
            ),
            layers: Math.min(limits.textureLayers, declared?.depth ?? Infinity),
          })
        },
      ] as const,
  )
  return {
    id: 'scene',
    inputs: {
      'scene.vertexOperands.capacity': (context) => deformationPlan(packOf(context), context).operands,
      'scene.deformations.capacity': (context) => deformationPlan(packOf(context), context).rows,
      'time.seconds': (context) => context.time,
      'time.delta': (context) => context.delta,
      'time.frame': (context) => context.frame,
      /** Metres inside `camera.cell`. */
      'camera.position': (context) => splitPosition(context.camera.position).local,
      'camera.cell': (context) => splitPosition(context.camera.position).cell,
      'camera.fov': ({ camera }) => {
        if (camera.projection === 'orthographic')
          throw fault('projection', ['camera', 'fov'], 'This pass requires a perspective field of view.')
        return camera.fov
      },
      'camera.orthographic': ({ camera }) => (camera.projection === 'orthographic' ? 1 : 0),
      'camera.height': ({ camera }) => (camera.projection === 'orthographic' ? camera.height : 0),
      'camera.far': ({ camera }) => (camera.projection === 'orthographic' ? camera.far : 0),
      'camera.near': (context) => context.camera.near,
      'camera.aperture': (context) => context.camera.aperture ?? defaultExposure.aperture,
      'camera.shutter': (context) => context.camera.shutter ?? defaultExposure.shutter,
      'camera.iso': (context) => context.camera.iso ?? defaultExposure.iso,
      /** Distance of the plane in focus, m. */
      'camera.focus': (context) => context.camera.focus ?? 10,
      'camera.exposure': (context) => exposureOf(context.camera),
      'camera.ev100': (context) => exposureValue(context.camera),
      /** Height of one rendered pixel at 1 m, m. */
      'scene.tileColumns': (ctx) => tileGrid(ctx.renderSize).columns,
      'scene.tileRows': (ctx) => tileGrid(ctx.renderSize).rows,
      'scene.tileCount': (ctx) => tileGrid(ctx.renderSize).count,
      'camera.pixelAngle': (context) => eyeOf(context).pixelAngle,
      /** array<vec4f,6>, see `frustumPlanes`. */
      'camera.frustum': (context) =>
        cameraPlanes(context.camera, context.outputSize[0] / context.outputSize[1]).flat(),
      /** Unit vector towards the sun, opposite to the direction of its light. */
      'sun.direction': (context) => {
        const light = sun(context)
        return light ? scaleVector(normalize(light.direction), -1) : [0, 1, 0]
      },
      /** Linear colour times illuminance on a surface that faces the sun, lx. */
      'sun.illuminance': (context) => {
        const light = sun(context)
        return light ? scaleVector(light.color, light.illuminance) : [0, 0, 0]
      },
      /** Changes when impostors have to be drawn again. */
      'scene.impostors.revision': (context) =>
        packed(context, 'impostor', (pack) => pack.impostorRevision()),
      /** See `ScenePack.casterChanges`. Caches of shadow maps ask for these. */
      'scene.casters.changes': (context) =>
        virtual.changedCut(context)
          ? [0, 0, 0, Infinity, 1]
          : packed(context, 'changes', (pack) => pack.casterChanges(viewOf(context))),
      'scene.instanceSlots': (context) => packed(context, 'slots', (pack) =>
        context.world.instances.map(instance => pack.slotOf(instance.id) ?? -1)),
      'scene.casters.dynamic': (context) => packed(context, 'dynamic', (pack) => pack.dynamicCasters()),
      'sun.angularRadius': (context) => sun(context)?.angularRadius ?? sunRadius,
      ...Object.fromEntries(counts),
      // A probe gets a fresh pack. Once a matching world has passed validation, only the
      // immutable dimensions may be reused; the live view still resolves its own slot mapping.
      ...Object.fromEntries(
        Object.entries(virtual.dimensions).map(([id, read]) => [
          id,
          (context: HostContext & { [probeValues]?: ProbeValues }) =>
            context[probeValues] ? packed(context, id, () => read(context)) : read(context),
        ]),
      ),
      ...virtual.inputs,
    },
    input(id, context) {
      const { environment } = context.world
      if (Object.hasOwn(environment, id)) return environment[id]
      if (Object.hasOwn(environmentDefaults, id)) return environmentDefaults[id]
      const range = /^(.+)\.(first|count)$/.exec(id)
      if (!range) return undefined
      const material = context.plan.document.materials.find((item) =>
        item.sets.some((set) => `${set}.${item.id}` === range[1]),
      )
      return (
        material &&
        packed(
          context,
          'records.' + material.id + '.' + range[2],
          (pack) => pack.records(material.id)[range[2] as 'first' | 'count'],
        )
      )
    },
    sizes: Object.fromEntries(textures),
    operations: {
      ...virtual.operations,
      'scene.upload': (context) => packOf(context).flush(context),
      'scene.deformUpload': (context) => uploadDeformations(context, packOf(context), viewOf(context)),
      'scene.selectLevels': runSelectLevels,
      'scene.cull': runCull,
      'scene.measure': runMeasure,
      'scene.impostorDraws': runImpostorDraws,
    },
  }
}
export { sceneData }
