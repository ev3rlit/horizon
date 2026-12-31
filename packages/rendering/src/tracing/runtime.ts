import type { Document } from '../ir/types'
import { fail } from '../ir/fault'
import { rotate } from '../scene/math'
import { exposureOf } from '../scene/camera'
import type { ViewCamera } from '../scene/types'
import { dataOf, type FixedFrame } from '../offline/frame'
import { binaryKey, assetIdentity } from '../offline/identity'
import { displayFilm, type FilmDisplay } from '../offline/film/display'
import { executionGraph, screenGraph } from './execution'
import { readPolicy } from './policy'
import { createPacker, type PackedScene } from './packing'
import { nativeSize, verifyGrid } from './native'
import { residentGL, residentWeb, type Resident } from './resident'
import { screenParameters, type ScreenLook } from './present-shader'
import { driver } from './device'
import { restoreGpu, type History } from './denoise'
import { guard, accumulate, tileEdge, type Work } from './film'
import type { Device, Usage, Film, Tile } from './types'

type Prior = {
  key: string
  session: object
  observation: string
  index: number
  time: number
  camera: ViewCamera
  history: History
}
export type View = { readonly id: string }
type Screen = {
  renderer: Resident
  canvas: OffscreenCanvas
  owner: Resources
  layout: string
  last?: { plan: Plan; camera: ViewCamera; index?: number; depth: number; deliveryKey: string }
}
type ViewState = { generation: number; prior?: Prior; screen?: Screen }
const views = new WeakMap<View, ViewState>()
function release(state: ViewState) {
  const screen = state.screen
  if (!screen) return
  screen.renderer.dispose()
  screen.owner.screens.delete(state)
  state.screen = undefined
}
/** A handle, not its label, owns the previous submitted observation. */
export function view(id: string) {
  const handle = Object.freeze({ id })
  views.set(handle, { generation: 0 })
  return handle
}
/** Invalidate both the resident frame and any pending publication. */
export function reset(handle: View) {
  const state = views.get(handle)
  if (!state) fail('trace.policy', ['view'], 'Unknown tracing view')
  state.generation++
  state.prior = undefined
  release(state)
}

function reproject(
  film: Film,
  world: Float32Array,
  frame: FixedFrame,
  region?: Tile,
  prev?: ViewCamera,
) {
  const { width: w, height: h } = film
  const motion = (film.motion = new Float32Array(w * h * 2).fill(NaN))
  if (!prev) return
  const depth = new Float32Array(w * h)
  const right = rotate(prev.rotation, [1, 0, 0]),
    up = rotate(prev.rotation, [0, 1, 0]),
    forward = rotate(prev.rotation, [0, 0, -1])
  const ortho = prev.projection === 'orthographic'
  const [sensorWidth, sensorHeight] = frame.size
  const scale = sensorHeight / (ortho ? prev.height : 2 * Math.tan(prev.fov / 2))
  for (let i = 0; i < w * h; i++) {
    if (film.instance[i] < 0) continue
    const x = world[i * 3] - prev.position[0],
      y = world[i * 3 + 1] - prev.position[1],
      z = world[i * 3 + 2] - prev.position[2]
    const distance = x * forward[0] + y * forward[1] + z * forward[2]
    if (distance <= prev.near || (ortho && distance > prev.far)) continue
    const s = ortho ? scale : scale / distance
    motion[2 * i] =
      sensorWidth / 2 -
      (region?.x ?? 0) +
      (x * right[0] + y * right[1] + z * right[2]) * s -
      ((i % w) + 0.5)
    motion[2 * i + 1] =
      sensorHeight / 2 -
      (region?.y ?? 0) -
      (x * up[0] + y * up[1] + z * up[2]) * s -
      (Math.floor(i / w) + 0.5)
    depth[i] = ortho ? distance : Math.sqrt(x * x + y * y + z * z)
  }
  return depth
}

type Resources = {
  gpu: Device
  packer: ReturnType<typeof createPacker>
  driver: ReturnType<typeof driver>
  screens: Set<ViewState>
  diagnostic: boolean
  generation: object
  schedule: <T>(run: () => Promise<T>) => Promise<T>
}
const resources = new WeakMap<Session, Resources>()
const plans = new WeakMap<Plan, PackedScene>()
export interface Session {
  readonly api: 'webgpu' | 'webgl2'
  readonly identity: string
  readonly closed: boolean
  dispose(): Promise<void>
}
function getResources(handle: Session) {
  const entry = resources.get(handle)
  if (!entry || handle.closed) fail('trace.capability', ['device'], 'Unknown or disposed session')
  return entry
}
/** Caller owns the underlying GPU device. Use a dedicated context for WebGL. */
export function session(
  gpu: Device,
  options: { diagnostic?: boolean; partition?: Parameters<typeof createPacker>[0] } = {},
): Session {
  const api = 'queue' in gpu ? ('webgpu' as const) : ('webgl2' as const)
  const device = driver(gpu),
    packer = createPacker(options.partition)
  let closed = false,
    queue = Promise.resolve()
  const platform =
    'queue' in gpu
      ? [gpu.adapterInfo?.vendor, gpu.adapterInfo?.architecture, gpu.adapterInfo?.description].map(
          (x) => x ?? '',
        )
      : [gpu.getParameter(gpu.RENDERER), gpu.getParameter(gpu.VERSION)]
  const identity = binaryKey('trace.device', { api, platform, host: globalThis.navigator?.userAgent })
  const handle = Object.freeze({
    api,
    identity,
    get closed() {
      return closed
    },
    dispose() {
      if (!closed) {
        closed = true
        queue = queue.then(() => {
          const owner = resources.get(handle)
          owner?.screens.forEach(release)
          device.dispose()
          packer.clear()
          resources.delete(handle)
        })
      }
      return queue
    },
  })
  resources.set(handle, {
    gpu,
    packer,
    driver: device,
    generation: {},
    screens: new Set(),
    diagnostic: options.diagnostic ?? false,
    schedule<T>(run: () => Promise<T>) {
      const result = queue.then(run)
      queue = result.then(
        () => {},
        () => {},
      )
      return result
    },
  })
  return handle
}
/** Bind an immutable observation and policy, independent of the file store and view history. */
export function prepare(
  frame: FixedFrame,
  document: Document,
  { device, region }: { device: Session; region?: Tile },
) {
  if (device.closed) fail('trace.capability', ['device'], 'Session disposed')
  if (!getResources(device).diagnostic) nativeSize(...frame.size)
  const policy = readPolicy(document)
  if (
    (policy.hybrid || policy.reuseDirect || policy.reuseIndirect) &&
    (device.api !== 'webgpu' || region)
  )
    fail(
      'trace.capability',
      ['output'],
      'Hybrid visibility and reservoirs require a full WebGPU observation',
    )
  const { options, scene } = dataOf(frame)
  const { seed, maxBounces, groups } = policy
  if (region) {
    const { x, y, width, height } = region
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > frame.size[0] ||
      y + height > frame.size[1]
    )
      fail('trace.policy', ['region'], 'A crop must fit one independent observation')
    region = Object.freeze({ ...region })
  }
  const packed = getResources(device).packer.pack(frame, groups, seed, policy.stable)
  const { geometryKey, placementKey, shaderKey } = packed
  const transport = {
    device: device.identity,
    geometryKey,
    placementKey,
    shaderKey,
    seed,
    maxBounces,
    groups,
    tileEdge,
    ...(device.api === 'webgl2' ? { batchLimit: 1 } : {}),
    // Conservative slab pruning changes which marginal hits can survive traversal.
    // A checkpoint from the earlier kernel cannot seed this film.
    algorithm: 'trace.mis.f32.2',
    ...(policy.hybrid ? { visibility: 'raster.1' } : {}),
    ...(policy.reuseDirect || policy.reuseIndirect
      ? { reuse: [policy.reuseDirect, policy.reuseIndirect] }
      : {}),
    ...(policy.stable ? { primary: 'stable.1' } : {}),
  }
  const key = binaryKey('trace.sum', { view: frame.viewKey, region, ...transport })
  const inputs = { ...scene.world.environment }
  delete inputs['time.seconds']
  const historyKey = binaryKey('trace.history', {
    ...transport,
    region,
    source: frame.sourceKey,
    lighting: assetIdentity(packed.sceneHead.slice(24, packed.inputOffset * 4)),
    inputs,
    size: frame.size,
    lens: options.lens,
    projection: scene.camera.projection,
    policy,
  })
  const plan = Object.freeze({ frame, device, policy, geometryKey, key, historyKey, region })
  plans.set(plan, packed)
  return plan
}
export type Plan = ReturnType<typeof prepare>
/** Build an inspectable render document for the prepared frame's resident inputs,
 * per-tile driver readbacks and reconstruction. No GPU commands are submitted. */
export function execution(plan: Plan, consumer: 'film' | 'screen' = 'film') {
  const packed = plans.get(plan)
  if (!packed) fail('trace.policy', ['plan'], 'Use a prepared tracing plan')
  const { gpu } = getResources(plan.device)
  if (consumer === 'screen') {
    if (plan.region || plan.policy.spp !== 1)
      fail('trace.policy', ['present'], 'A live surface needs full-grid 1 SPP')
    nativeSize(...plan.frame.size)
    return screenGraph(plan.policy, plan.device.api, plan.frame.size)
  }
  if (
    plan.policy.hybrid ||
    plan.policy.reuseDirect ||
    plan.policy.reuseIndirect ||
    plan.policy.nativeResolve
  )
    fail('trace.capability', ['output'], 'Use execution(plan, "screen") for resident-only estimators')
  return executionGraph(plan.policy, {
    api: plan.device.api,
    geometryWords: packed.geometry.length / 4,
    sceneWords: packed.sceneLength / 4,
    textureWidth: 'queue' in gpu ? 4096 : Math.min(4096, Number(gpu.getParameter(gpu.MAX_TEXTURE_SIZE))),
  })
}

export type Request = Work & {
  view?: View
  cut?: boolean
  /** A file consumer may replace the default grade instead of computing two displays. */
  develop?: (
    film: Pick<Film, 'width' | 'height' | 'radiance' | 'emission' | 'depth'>,
    exposure: number,
  ) => Uint8Array
  display?: FilmDisplay
  exposure?: number
  reactive?: Uint8Array
}
/** Commit temporal history only after the last authorized readback. The store accepts independent frames only. */
export function run(plan: Plan, request: Request = {}) {
  const { device, frame, key, historyKey, policy } = plan
  const packed = plans.get(plan)
  if (!packed) fail('trace.policy', ['plan'], 'Use a prepared tracing plan')
  if (policy.hybrid || policy.reuseDirect || policy.reuseIndirect || policy.nativeResolve)
    fail('trace.capability', ['output'], 'Use present() for resident-only estimators')
  const backend = getResources(device)
  const state = request.view && views.get(request.view)
  const { frames, iterations } = policy
  if ((request.view && !state) || (frames && (!state || request.store || request.resume)))
    fail('trace.policy', ['output', 'temporal'], 'History requires a live view without a film store')
  if (request.cut && request.view) reset(request.view)
  const generation = state && ++state.generation
  const work = {
    ...request,
    authorize: () =>
      !device.closed && generation === state?.generation && request.authorize?.() !== false,
  }
  return backend.schedule(async () => {
    guard(work)
    if (state) release(state)
    const { scene, options } = dataOf(frame)
    const index = options.frame
    const prior = state?.prior
    const continuous =
      frames &&
      prior &&
      prior.session === backend.generation &&
      prior.key === historyKey &&
      index === prior.index + 1 &&
      frame.time >= prior.time
    const previous = continuous ? prior : undefined
    const stats: Usage = {
      uploads: 0,
      bytes: 0,
      submissions: 0,
      builds: packed.builds,
      triangles: packed.triangles,
    }
    const start = performance.now()
    const dispatch = await backend.driver.bind(packed, stats)
    const bound = performance.now()
    const { region } = plan
    const [width, height] = region ? [region.width, region.height] : frame.size
    const { film, xyz } = await accumulate(
      width,
      height,
      key,
      policy,
      dispatch,
      work,
      device.api === 'webgl2' ? 1 : 8,
      region,
    )
    const traced = performance.now()
    // A stationary observation can use an exact pixel correspondence. Sampling
    // jitter and a new frame index do not move a light or a subpixel edge.
    const stationary =
      previous?.time === frame.time &&
      binaryKey('trace.camera', previous.camera) === binaryKey('trace.camera', scene.camera)
    const expectedDepth = stationary
      ? undefined
      : xyz && reproject(film, xyz, frame, region, previous?.camera)
    if (stationary) film.motion = new Float32Array(width * height * 2)
    const { radiance, direct, indirect, history } = await restoreGpu(
      film,
      {
        iterations,
        frames,
        history: previous?.history,
        expectedDepth,
        stationary,
        reactive: request.reactive,
      },
      backend.gpu,
    )
    if (iterations) {
      stats.bytes +=
        width * height * 7 * 16 +
        (device.api === 'webgpu' ? 2 * height * Math.ceil(width / 16) * 256 + iterations * 16 : 16)
    }
    const restored = performance.now()
    const exposure = request.exposure ?? exposureOf(scene.camera)
    const rgb = request.develop
      ? request.develop(
          { width, height, radiance, emission: film.emission, depth: film.depth },
          exposure,
        )
      : displayFilm({ width, height, radiance, depth: film.depth }, exposure, request.display)
    if (!(rgb instanceof Uint8Array) || rgb.length !== width * height * 3)
      fail('film.display', ['display'], 'Expected one RGB triplet per pixel')
    guard(work)
    const guideKey = binaryKey('trace.guides.1', {
      view: frame.viewKey,
      region,
      geometry: plan.geometryKey,
      motion: policy.motion,
      from: previous?.observation,
    })
    const deliveryKey = binaryKey('trace.delivery.1', {
      key,
      spp: film.spp,
      guideKey,
      history: previous?.observation,
      frames,
      iterations,
      reactive: request.reactive && assetIdentity(request.reactive),
      exposure,
      display: request.display,
      developed: request.develop ? assetIdentity(rgb) : undefined,
    })
    if (state)
      state.prior =
        history && index !== undefined
          ? {
              session: backend.generation,
              observation: deliveryKey,
              index,
              time: frame.time,
              key: historyKey,
              camera: scene.camera,
              history,
            }
          : undefined
    let accepted = 0,
      historyLength = 0
    if (history)
      for (const n of history.length) {
        if (n > 1) accepted++
        historyLength = Math.max(historyLength, n)
      }
    return {
      api: device.api,
      guideKey,
      deliveryKey,
      sourceKey: frame.sourceKey,
      viewKey: frame.viewKey,
      film,
      rgb,
      restored: { radiance, direct, indirect },
      stats: {
        ...stats,
        accepted,
        historyLength,
        bindMs: bound - start,
        traceMs: traced - bound,
        restoreMs: restored - traced,
        totalMs: performance.now() - start,
      },
    }
  })
}

/** Only the screen consumer owns a surface. A diagnostic film request never implicitly reads it. */
export type PresentRequest = Pick<Work, 'signal' | 'authorize'> & {
  view: View
  canvas: OffscreenCanvas
  cut?: boolean
  reactive?: Uint8Array
  look?: ScreenLook
  /** Optional 64-byte experimental counters. No full frame readback. */
  counters?: boolean
}
export function present(plan: Plan, request: PresentRequest) {
  const packed = plans.get(plan)
  const { frame, device, policy } = plan
  const backend = getResources(device)
  const state = views.get(request.view)
  if (!packed || !state) fail('trace.policy', ['present'], 'Use a prepared plan and live view')
  const { canvas, look = {} } = request
  const [width, height] = frame.size
  verifyGrid(frame.size, canvas.width, canvas.height, 'canvas')
  if (plan.region || policy.spp !== 1)
    fail('trace.policy', ['present'], 'A live surface needs full-grid 1 SPP')
  screenParameters(look)
  const generation = ++state.generation
  const check = () =>
    guard({
      signal: request.signal,
      authorize: () =>
        !device.closed && state.generation === generation && request.authorize?.() !== false,
    })
  return backend.schedule(async () => {
    check()
    verifyGrid(frame.size, canvas.width, canvas.height, 'canvas')
    const start = performance.now()
    const { scene, options } = dataOf(frame)
    const index = options.frame
    const layout = binaryKey('trace.resident.1', {
      size: frame.size,
      hybrid: policy.hybrid,
      di: policy.reuseDirect,
      gi: policy.reuseIndirect,
      shader: packed.shaderKey,
    })
    if (
      state.screen &&
      (state.screen.layout !== layout ||
        state.screen.owner !== backend ||
        state.screen.canvas !== canvas)
    )
      release(state)
    const gpu = backend.gpu
    const stats: Usage = {
      uploads: 0,
      submissions: 0,
      bytes: 0,
      builds: packed.builds,
      triangles: packed.triangles,
    }
    const web = 'queue' in gpu ? gpu : undefined
    web?.pushErrorScope('validation')
    web?.pushErrorScope('out-of-memory')
    let popped = false
    let result: Awaited<ReturnType<Resident['frame']>> | undefined
    try {
      if (!state.screen) {
        const renderer =
          'queue' in gpu
            ? residentWeb(gpu, backend.driver, canvas, policy)
            : residentGL(gpu, backend.driver, canvas)
        state.screen = { owner: backend, renderer, canvas, layout }
        backend.screens.add(state)
      }
      const screen = state.screen
      const last = screen.last
      const refilter = !!last && !request.cut && last.plan.key === plan.key
      const continuous =
        !refilter &&
        policy.frames &&
        !request.cut &&
        last &&
        last.plan.historyKey === plan.historyKey &&
        last.index !== undefined &&
        index === last.index + 1 &&
        last.plan.frame.time <= frame.time
      const previous = continuous ? last : undefined
      const stationary =
        previous?.plan.frame.time === frame.time &&
        binaryKey('trace.camera', previous.camera) === binaryKey('trace.camera', scene.camera)
      if (!refilter) await backend.driver.bind(packed, stats, 'resident')
      check()
      const bound = performance.now()
      result = await screen.renderer.frame({
        refilter,
        packed,
        check,
        look,
        policy,
        width,
        height,
        frames: policy.frames,
        iterations: policy.iterations,
        nativeResolve: policy.nativeResolve,
        cut: !previous,
        stationary,
        prevCamera: previous?.camera,
        reactive: request.reactive,
        counters: request.counters,
      })
      const problems = web ? Promise.all([web.popErrorScope(), web.popErrorScope()]) : undefined
      popped = true
      const issue = (await problems)?.find(Boolean)
      if (issue) fail('trace.capability', ['present'], issue.message)
      check()
      const depth = Math.min(policy.frames ?? 1, (previous?.depth ?? 0) + 1)
      const deliveryKey = binaryKey('trace.present.1', {
        key: plan.key,
        look,
        policy,
        from: previous?.deliveryKey,
        reactive: request.reactive && assetIdentity(request.reactive),
      })
      result.commit()
      screen.last = { plan, index, camera: scene.camera, depth, deliveryKey }
      state.prior = undefined
      return {
        key: plan.key,
        sourceKey: frame.sourceKey,
        viewKey: frame.viewKey,
        deliveryKey,
        width,
        height,
        spp: 1,
        paths: refilter ? 0 : width * height,
        api: device.api,
        stats: {
          ...stats,
          bytes: stats.bytes + result.bytes,
          submissions: web ? 1 : refilter ? 0 : 2,
          counters: result.counters,
          historyFrames: depth,
          readbackBytes: result.counters ? 64 : 0,
          bindMs: bound - start,
          submissionMs: performance.now() - start,
        },
      }
    } catch (error) {
      result?.discard()
      if (!state.screen?.last && state.screen?.owner === backend) release(state)
      throw error
    } finally {
      if (web && !popped) await Promise.all([web.popErrorScope(), web.popErrorScope()])
    }
  })
}

/** Reprint an already submitted linear result, without changing the estimator or history. */
export function redisplay(view: View, look: ScreenLook) {
  const state = views.get(view),
    screen = state?.screen
  const last = screen?.last
  if (!screen || !last) fail('trace.policy', ['view'], 'No live frame to display')
  verifyGrid(last.plan.frame.size, screen.canvas.width, screen.canvas.height, 'display')
  screen.renderer.redisplay(look)
  return {
    key: last.plan.key,
    paths: 0,
    deliveryKey: binaryKey('trace.reprint.1', { frame: last.deliveryKey, look }),
  }
}
