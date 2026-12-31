import { assetIdentity as binary, binaryKey as keyOf, byteOrder } from './identity'
export { binaryKey as keyOf } from './identity'
import { render } from '../render'
import { freeze } from '../ir/data'
import { fail } from '../ir/fault'
import { validateWorld, validateCamera } from '../scene/validate'
import type { RenderScene } from '../host/types'
import { linkMaterials, type HeightBinding } from './material'
import { displaceWorld } from './geometry'
import type { RenderWorld, GeometryOptions, Vec3, UV } from './types'

export type FrameOptions = Readonly<{
  time: number
  frame?: number
  shutter?: number
  size?: UV
  inputs?: RenderWorld['environment']
  sky?: { horizon: Vec3; zenith: Vec3 }
  diffuse?: boolean
  lens?: { focusM: number; sensorHeightM: number }
  heights?: readonly HeightBinding[]
  /** Also bound a curved cut for these adjacent frames and shutter observations. */
  refinementViews?: GeometryOptions['views']
  maxTriangles?: number
}>
export type FixedFrame = Readonly<{ sourceKey: string; viewKey: string; time: number; size: UV }>
export type CapturedScene = Readonly<{
  schema: 'render.frame.1'
  scene: Omit<RenderScene, 'at' | 'modules'>
  options: FrameOptions
}>

function unique<T extends { id: string }>(items: readonly T[], kind: string) {
  const seen = new Set<string>()
  for (const { id } of items) {
    if (!id || seen.has(id)) fail('frame.duplicate', [kind, id], 'Expected a unique identifier')
    seen.add(id)
  }
  return seen
}
function validate(world: RenderWorld) {
  const meshes = unique(world.meshes, 'meshes'),
    surfaces = unique(world.surfaces, 'surfaces'),
    textures = unique(world.textures, 'textures')
  unique(world.lights, 'lights')
  unique(world.instances, 'instances')
  if (world.virtualGeometry)
    fail(
      'geometry.page',
      ['world', 'virtualGeometry'],
      'Provide a complete resident triangle cut before offline evaluation',
      { needs: 'page.resident' },
    )
  if (world.deformations)
    fail('op.unsupported', ['world', 'deformations'], 'Resolve deformation samples before freezing')
  for (const t of world.textures)
    if (t.width < 1 || t.height < 1 || t.pixels.length !== 4 * t.width * t.height)
      fail('asset.missing', ['textures', t.id], 'Expected a complete RGBA texture')
  for (const s of world.surfaces) {
    for (const [name, id] of Object.entries(s.textures ?? {}))
      if (!textures.has(id))
        fail('asset.missing', ['surfaces', s.id, 'textures', name], 'Missing texture', {
          id,
          needs: 'asset.bytes',
        })
  }
  for (const i of world.instances) {
    if (!meshes.has(i.mesh) || !surfaces.has(i.surface))
      fail('asset.missing', ['instances', i.id], 'Unknown mesh or surface', {
        mesh: i.mesh,
        surface: i.surface,
      })
  }
  for (const l of world.lights) {
    const power = l.kind === 'directional' ? l.illuminance : l.candela
    if (!Number.isFinite(power) || power < 0 || !l.color.every((c) => Number.isFinite(c) && c >= 0))
      fail('type.unit', ['lights', l.id], 'Expected finite nonnegative light intensity', {
        unit: l.kind === 'directional' ? 'lx' : 'cd',
      })
    if ((l.kind === 'point' || l.kind === 'spot') && l.radius)
      fail('op.unsupported', ['lights', l.id, 'radius'], 'Use a point or a real area emitter')
  }
}
const snapshots = new WeakMap<FixedFrame, CapturedScene>()
// A value-only lighting edit can keep a resident displacement cut. Use the verified
// mesh digests already computed at freeze time, never an author's revision alone.
const topology = new WeakMap<RenderWorld['meshes'], string>()
export function topologyOf(frame: FixedFrame) {
  return topology.get(dataOf(frame).scene.world.meshes) ?? frame.sourceKey
}
export function dataOf(frame: FixedFrame) {
  const data = snapshots.get(frame)
  if (!data) fail('frame.unknown', ['frame'], 'Use freezeFrame or restoreFrame')
  return data
}
/** Copy only at the authoring boundary. Typed arrays are never returned by reference. */
export function captureFrame(frame: FixedFrame): CapturedScene {
  return structuredClone(dataOf(frame))
}
/** Validate a captured scene and recompute its immutable source and view identities. */
export function restoreFrame(input: CapturedScene) {
  if (input.schema !== 'render.frame.1') fail('frame.version', ['schema'], 'Unknown frame version')
  return freezeFrame(input.scene, input.options)
}
function validateTime(options: FrameOptions) {
  const { time, frame } = options
  if (
    !Number.isFinite(time) ||
    time < 0 ||
    [frame, options.shutter].some((v) => v !== undefined && (!Number.isSafeInteger(v) || v < 0))
  )
    fail('frame.time', ['time'], 'Invalid time or frame')
}
function validateView(camera: RenderScene['camera'], options: FrameOptions) {
  if (
    ![...camera.rotation, ...camera.position, camera.near].every(Number.isFinite) ||
    !(camera.near > 0) ||
    Math.abs(Math.hypot(...camera.rotation) - 1) > 1e-5 ||
    (camera.projection === 'orthographic'
      ? !(camera.height > 0 && camera.far > camera.near)
      : !(camera.fov > 0 && camera.fov < Math.PI))
  )
    fail('frame.camera', ['camera'], 'Expected a finite, normalized camera')
  validateCamera(camera)
  for (const [i, view] of (options.refinementViews ?? []).entries()) {
    if (!view || view.size?.length !== 2 || !view.size.every((x) => Number.isSafeInteger(x) && x > 0))
      fail('geometry.view', ['refinementViews', i], 'Expected a positive pixel size')
    validateCamera(view.camera)
  }
  if (
    options.lens &&
    (![options.lens.sensorHeightM, options.lens.focusM, camera.aperture].every(
      (v) => v !== undefined && v > 0 && Number.isFinite(v),
    ) ||
      camera.projection === 'orthographic')
  )
    fail('camera.lens', ['camera', 'lens'], 'Expected a physical perspective lens')
}

/** Move the camera and clock of an immutable world. Discrete source callbacks are never rerun. */
export function reframeFrame(
  frozen: FixedFrame,
  {
    camera: next,
    time,
    frame,
    shutter,
  }: {
    camera: RenderScene['camera']
    time: number
    frame: number
    shutter?: number
  },
): FixedFrame {
  const { scene, options: previous } = dataOf(frozen)
  if (frame === undefined) fail('frame.time', ['frame'], 'Supply an integer frame')
  const { shutter: priorShutter, ...base } = previous
  const options: FrameOptions = {
    ...base,
    time,
    frame,
    ...(shutter !== undefined && { shutter }),
    ...(Object.hasOwn(base.inputs ?? {}, 'time.seconds') && {
      inputs: { ...base.inputs, 'time.seconds': time },
    }),
  }
  validateTime(options)
  const camera = structuredClone(next)
  validateView(camera, options)
  const world = { ...scene.world, environment: { ...scene.world.environment, 'time.seconds': time } }
  return snapshot(frozen.sourceKey, { ...scene, camera, world }, frozen.size, options)
}

/** Snapshot the world, camera, assets and inputs at one time in seconds. Discrete scenes also require a frame index. */
export function freezeFrame(source: RenderScene, request: FrameOptions): FixedFrame {
  const options = structuredClone(request)
  const { time, frame, heights = [], sky } = options
  const size = options.size ?? source.size
  if (
    !size ||
    size.length !== 2 ||
    !size.every((v) => Number.isSafeInteger(v) && v > 0 && v <= 16384) ||
    size[0] * size[1] > 2 ** 25
  )
    fail('frame.size', ['size'], 'Invalid render dimensions')
  validateTime(options)
  if (source.modules?.length)
    fail('op.unsupported', ['modules'], 'Supply immutable inputs in place of host callbacks')
  if (source.at && frame === undefined)
    fail('frame.input', ['frame'], 'Supply an integer frame for a discrete scene')
  const sample = source.at?.(frame!)
  const document = render.parse(render.serialize(source.document))
  const camera = structuredClone(sample?.camera ?? source.camera)
  validateView(camera, options)
  const draft = structuredClone(sample?.world ?? source.world)
  const original = draft.virtualGeometry
    ? displaceWorld(draft, { maxTriangles: options.maxTriangles })
    : draft
  if (Object.hasOwn(options.inputs ?? {}, 'time.seconds') && options.inputs!['time.seconds'] !== time)
    fail('frame.input', ['inputs', 'time.seconds'], 'Use one clock for both outputs')
  const environment: RenderWorld['environment'] = {
    ...original.environment,
    ...options.inputs,
    'time.seconds': time,
  }
  for (const [id, value] of Object.entries(environment))
    if (!(typeof value === 'number' ? Number.isFinite(value) : value.every(Number.isFinite)))
      fail('frame.input', ['inputs', id], 'Expected finite data')
  const world = { ...original, environment }
  validate(world)
  validateWorld(world)
  if (sky && ![...sky.horizon, ...sky.zenith].every((v) => v >= 0 && Number.isFinite(v)))
    fail('type.unit', ['sky'], 'Expected nonnegative luminance')
  if (new Set(heights.map((h) => h.surface)).size !== heights.length)
    fail('geometry.bounds', ['heights'], 'Duplicate height binding')
  for (const h of heights)
    if (!(
      h.maxEdgeM > 0 &&
      Number.isFinite(h.maxEdgeM) &&
      h.bounds.every(Number.isFinite) &&
      h.bounds[1] >= h.bounds[0] &&
      (!('widthM' in h) || (Number.isFinite(h.widthM) && h.widthM! > 0))
    ))
      fail('geometry.bounds', ['heights', h.surface], 'Invalid height interval or sampling width')
  const sorted = <T extends { id: string }>(a: readonly T[]) =>
    [...a].sort((a, b) => byteOrder(a.id, b.id))
  const programs = new Set(world.surfaces.map((s) => s.program))
  const meshes = new Set(world.instances.map((i) => i.mesh))
  const textures = new Set(world.surfaces.flatMap((s) => Object.values(s.textures ?? {})))
  // Keep provenance and unreferenced authoring assets in the snapshot, outside the transport key.
  const materials = sorted(document.materials.filter((m) => programs.has(m.id))).map(
    ({ description, graph, ...program }) => ({
      ...program,
      graph: graph && {
        ...graph,
        steps: graph.steps.map((step) => {
          if (!step.params || !Object.hasOwn(step.params, 'origin')) return step
          const { origin, ...params } = step.params
          return { ...step, params }
        }),
      },
    }),
  )
  const content = {
    version: document.version,
    materials,
    fields: sorted(
      document.features.filter((f) => f.implementations.some((i) => i.modules?.some((m) => m.field))),
    ),
    meshes: sorted(world.meshes.filter((m) => meshes.has(m.id))).map((m) => ({
      ...m,
      positions: binary(m.positions),
      indices: binary(m.indices),
      normals: binary(m.normals),
      uvs: m.uvs && binary(m.uvs),
      colors: m.colors && binary(m.colors),
      tangents: m.tangents && binary(m.tangents),
      levels: m.levels?.map((l) => ({ ...l, indices: binary(l.indices) })),
    })),
    textures: sorted(world.textures.filter((t) => textures.has(t.id))).map((t) => ({
      ...t,
      pixels: binary(t.pixels),
    })),
    instances: world.instances,
    surfaces: sorted(world.surfaces),
    lights: world.lights,
    sky: sky ?? { horizon: [0, 0, 0], zenith: [0, 0, 0] },
    heights: heights
      .map((h) => ({ ...h, widthM: h.widthM ?? 0.0005 }))
      .sort((a, b) => byteOrder(a.surface, b.surface)),
    diffuse: !!options.diffuse,
  }
  const sourceKey = keyOf('source', content)
  topology.set(
    world.meshes,
    keyOf('topology', {
      meshes: content.meshes,
      instances: content.instances,
      heights: content.heights,
      textures: content.textures,
      surfaces: content.surfaces,
      materials: materials.filter((m) =>
        world.surfaces.some((s) => s.program === m.id && heights.some((h) => h.surface === s.id)),
      ),
      fields: heights.length ? content.fields : [],
      maxTriangles: options.maxTriangles,
    }),
  )
  return snapshot(sourceKey, { document, world, camera, scale: source.scale }, size, options)
}

function snapshot(sourceKey: string, source: CapturedScene['scene'], size: UV, options: FrameOptions) {
  const { document, world, camera } = source
  const { frame, time } = options
  const { environment } = world
  const { aperture, iso, shutter, ...projection } = camera
  const viewKey = keyOf('observation', {
    sourceKey,
    projection: { ...projection, projection: camera.projection ?? 'perspective' },
    size,
    frame,
    time,
    shutter: options.shutter,
    lens: options.lens && { ...options.lens, aperture },
    environment,
    scale: source.scale ?? [1, 1],
  })
  const fixed = freeze({ sourceKey, viewKey, time, size: [size[0], size[1]] as UV })
  const scene = {
    world,
    document,
    camera,
    size: fixed.size,
    scale: source.scale && ([...source.scale] as UV),
  }
  snapshots.set(fixed, freeze({ schema: 'render.frame.1', scene, options }))
  return fixed
}
export function linkFrame(frame: FixedFrame) {
  const { scene, options } = dataOf(frame)
  const { shade, emits, heights, heightInputs, field } = linkMaterials(
    scene.document,
    scene.world,
    options.heights ?? [],
    !!options.diffuse,
  )
  // A camera window is a set of geometric constraints. Shutter weights and
  // playback order do not influence the cut. Display controls stay out of K.
  const views = [{ camera: scene.camera, size: frame.size }, ...(options.refinementViews ?? [])]
  const refinement =
    views.length > 1 && options.heights?.some((h) => h.curvatureBound)
      ? {
          window: [
            ...new Set(
              views.map(({ camera, size }) => {
                const { aperture, iso, shutter, ...projection } = camera
                return keyOf('refinement', {
                  projection: { ...projection, projection: camera.projection ?? 'perspective' },
                  size,
                })
              }),
            ),
          ].sort(),
        }
      : {}
  return {
    shade,
    refinement,
    heightInputs,
    emits,
    field,
    geometry: {
      heights,
      maxTriangles: options.maxTriangles ?? 8000000,
      views,
    },
  }
}
