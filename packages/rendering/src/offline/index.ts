/** Optional production entry point. No file system or device is opened at import. @module */
import { binaryKey, assetIdentity } from './identity'
import { filmArithmetic } from './film/checkpoint'
import { displaySettings } from './film/display'
import { fail } from '../ir/fault'
import { exposureOf } from '../scene/camera'
import type { Document } from '../ir/types'
import { dataOf, keyOf, linkFrame, type FixedFrame } from './frame'
import { readPolicy, realtime } from './policy'
import { inspectCut } from './geometry/identity'
import { displaceWorld, prepareGeometry } from './geometry'
import { createIntegrator } from './transport'
import { displayFilm, renderFilm, type Film, type FilmDisplay, type FilmOptions } from './film'
import type { Vec3 } from './types'
export { transmit } from './medium'
export {
  freezeFrame,
  reframeFrame,
  captureFrame,
  restoreFrame,
  type CapturedScene,
  type FixedFrame,
  type FrameOptions,
} from './frame'
export { bindHeight, physicalMaterial, rest, type HeightBinding } from './material'
export * from './policy'
export {
  memoryFilmStore,
  displayFilm,
  sampleCenter,
  renderFilm,
  combineFilms,
  type FilmStore,
  type FilmWriter,
  type FilmDisplay,
  type FilmCenter,
  type Film,
  type FilmOptions,
} from './film'
export { prepareGeometry, displaceWorld, createIntegrator }
export { observeCenters } from './geometry/observe'
export type * from './types'
export const traceVersion = 'cpu.surface.mis.concentric.f64@2'

export type OutputOptions = Omit<FilmOptions, 'width' | 'height' | 'key' | 'spp' | 'shutter'> & {
  exposure?: number
  display?: FilmDisplay
}
const black: Vec3 = [0, 0, 0]
// Geometry has no sequence state. Only a fully prepared cut for the exact
// frozen observation can be reused across independent seeds or resumed jobs.
const geometryForFrame = new WeakMap<
  FixedFrame,
  { mesh: ReturnType<typeof prepareGeometry>; cut: ReturnType<typeof inspectCut> }
>()
/** Prepare the CPU integrator and accumulation identity without tracing or opening a film store. */
export function prepareTrace(frame: FixedFrame, policy: Document) {
  const { scene, options } = dataOf(frame),
    { spp, seed, maxBounces, groups } = readPolicy(policy)
  const { geometry, shade, emits, field, refinement } = linkFrame(frame)
  const [width, height] = frame.size
  let prepared = geometryForFrame.get(frame)
  if (!prepared) {
    const mesh = prepareGeometry(scene.world, geometry)
    prepared = { mesh, cut: inspectCut(mesh.world) }
    geometryForFrame.set(frame, prepared)
  }
  const { mesh, cut } = prepared
  const { horizon, zenith } = options.sky ?? { horizon: black, zenith: black }
  const integrator = createIntegrator(mesh, shade, {
    width,
    height,
    seed,
    camera: scene.camera,
    time: frame.time,
    frame: options.frame,
    shutter: options.shutter,
    maxBounces,
    groups,
    emits,
    lens: options.lens,
    skyActive: [...horizon, ...zenith].some((v) => v > 0),
    sky: (direction) => {
      const t = Math.max(0, direction[1])
      return [
        horizon[0] * (1 - t) + zenith[0] * t,
        horizon[1] * (1 - t) + zenith[1] * t,
        horizon[2] * (1 - t) + zenith[2] * t,
      ]
    },
  })
  const runtime =
    typeof process === 'undefined'
      ? globalThis.navigator?.userAgent
      : [process.version, process.versions.v8, process.arch, process.platform]
  const key = keyOf('accumulation', {
    view: frame.viewKey,
    seed,
    maxBounces,
    groups,
    implementation: traceVersion,
    surface: cut.signature,
    film: filmArithmetic,
    ...refinement,
    runtime,
    triangles: mesh.triangles,
  })
  return { integrator, key, width, height, spp, triangles: mesh.triangles, cut, field }
}

function preview(frame: FixedFrame) {
  const { scene, options } = dataOf(frame)
  const world = options.heights?.length
    ? displaceWorld(scene.world, linkFrame(frame).geometry)
    : scene.world
  // The frame host owns time.seconds. A second provider would cause a host input conflict.
  const environment = { ...world.environment }
  delete environment['time.seconds']
  return {
    kind: 'realtime' as const,
    sourceKey: frame.sourceKey,
    viewKey: frame.viewKey,
    time: frame.time,
    scene: { ...scene, size: frame.size, world: structuredClone({ ...world, environment }) },
  }
}

/** Display changes consume only the already averaged linear data. */
export function deliver(film: Film, exposure: number, display?: FilmDisplay) {
  const rgb = displayFilm(film, exposure, display)
  return {
    rgb,
    deliveryKey: binaryKey('delivery', {
      accumulation: film.key,
      size: [film.width, film.height],
      exposure,
      display: displaySettings(display),
      encoding: 'srgb8@1',
      channels: {
        emission: assetIdentity(film.emission),
        direct: assetIdentity(film.direct),
        indirect: assetIdentity(film.indirect),
        radiance: assetIdentity(film.radiance),
        normal: assetIdentity(film.normal),
        depth: assetIdentity(film.depth),
        instance: assetIdentity(film.instance),
        counts: assetIdentity(film.counts),
        variance: assetIdentity(film.variance),
        rgb: assetIdentity(rgb),
      },
    }),
  }
}

async function trace(frame: FixedFrame, policy: Document, options: OutputOptions) {
  const { integrator, key, width, height, spp, triangles } = prepareTrace(frame, policy)
  const {
    scene,
    options: { shutter },
  } = dataOf(frame)
  const film = await renderFilm(integrator, { ...options, width, height, key, spp, shutter })
  const delivered = deliver(film, options.exposure ?? exposureOf(scene.camera), options.display)
  return {
    kind: 'path' as const,
    film,
    triangles,
    sourceKey: frame.sourceKey,
    viewKey: frame.viewKey,
    ...delivered,
  }
}
/** The realtime result is a RenderScene ready for renderer.view or view.update.
 * The CPU result contains linear layers and a separately encoded image. */
export function output(
  frame: FixedFrame,
  policy: ReturnType<typeof realtime>,
): Promise<ReturnType<typeof preview>>
export function output(
  frame: FixedFrame,
  policy: Document,
  options?: OutputOptions,
): ReturnType<typeof trace>
export async function output(
  frame: FixedFrame,
  policy: ReturnType<typeof realtime> | Document,
  options: OutputOptions = {},
) {
  if (options.signal?.aborted || options.authorize?.() === false)
    fail('job.cancelled', ['output'], 'The request is no longer active')
  if (policy.kind === 'realtime') return preview(frame)
  if (policy.kind !== 'rendering') fail('policy.unknown', ['output'], 'Unknown output policy')
  return trace(frame, policy, options)
}
