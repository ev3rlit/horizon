/** A single worker owns both GPU outputs of a print view. Renderer changes keep one BVH cache. */
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { scanWebAPI } from './native'
import { scanFrame, scanPlayback, type ScanOptions } from './offline'
import { scanTracePolicy, scanLivePolicy, type LiveOptions } from './trace-policy'

type Command = {
  id: number
  api: string | null
  shot: 0 | 1
  settings: ScanOptions
  live: boolean
  look: tracing.ScreenLook
  features: LiveOptions
  counters?: boolean
  spp: number
}
const worker = self as unknown as { postMessage: (data: unknown, transfers?: Transferable[]) => void }
const surface = new OffscreenCanvas(1, 1)
const playback = scanPlayback()
let committed: { key: string; historyKey: string; history: number } | undefined
const history = tracing.view('scan.preview')
async function open(api: string | null) {
  scanWebAPI(api)
  const hardware = await (api === 'webgl2'
    ? createWebGL2Device({ canvas: surface })
    : createWebGPUDevice())
  try {
    return { hardware, device: tracing.session(hardware.gpu) }
  } catch (error) {
    hardware.dispose()
    throw error
  }
}
let active: Awaited<ReturnType<typeof open>> | undefined
let queue = Promise.resolve(),
  generation = 0
let prefix: { key: string; spp: number; store: offline.FilmStore } | undefined

async function draw(command: Command, stamp: number) {
  const { id, api, live, shot, settings, spp } = command
  const valid = () => generation === stamp
  if (!valid()) return
  const { device } = (active ??= await open(api))
  if (!valid()) return
  const frame = (live ? playback : scanFrame)(shot, settings)
  const production = scanTracePolicy(spp)
  const plan = tracing.prepare(frame, live ? scanLivePolicy(production, command.features) : production, {
    device,
  })
  const [width, height] = frame.size
  if (live) {
    if (surface.width !== width || surface.height !== height) {
      tracing.reset(history)
      committed = undefined
      surface.width = width
      surface.height = height
    }
    const start = performance.now()
    const look = command.look
    let paths = 0
    let stats: Awaited<ReturnType<typeof tracing.present>>['stats'] | undefined
    if (committed && committed.key === plan.key && committed.historyKey === plan.historyKey)
      tracing.redisplay(history, look)
    else {
      const result = await tracing.present(plan, {
        view: history,
        canvas: surface,
        look,
        authorize: valid,
        counters: command.counters,
      })
      paths = result.paths
      stats = result.stats
      committed = { key: plan.key, historyKey: plan.historyKey, history: result.stats.historyFrames }
    }
    if (!valid()) return
    const bitmap = surface.transferToImageBitmap()
    tracing.verifyGrid(frame.size, bitmap.width, bitmap.height, 'bitmap')
    worker.postMessage(
      {
        id,
        api: device.api,
        width,
        height,
        viewKey: frame.viewKey,
        sourceKey: frame.sourceKey,
        history: committed.history,
        paths,
        key: plan.key,
        time: frame.time,
        spp: 1,
        bitmap,
        elapsed: performance.now() - start,
        look,
        stats,
      },
      [bitmap],
    )
    return
  }
  committed = undefined
  tracing.reset(history)
  const reuse = prefix?.key === plan.key && prefix.spp <= spp ? prefix : undefined
  const store = reuse?.store ?? offline.memoryFilmStore()
  let tick = -1
  const result = await tracing.run(plan, {
    authorize: valid,
    store,
    resume: !!reuse,
    onProgress({ paths }) {
      if (live || !valid()) return
      const progress = Math.floor((100 * ((reuse?.spp ?? 0) + paths / (width * height))) / spp)
      if (progress !== tick) worker.postMessage({ id, progress: (tick = progress), api: device.api })
    },
  })
  if (!valid()) return
  if (store) prefix = { key: plan.key, spp, store }
  const { film, restored, rgb, viewKey, sourceKey, stats } = result
  if (!film.counts.every((n) => n === film.spp)) throw Error('완료되지 않은 픽셀이 있습니다.')
  // The session can still reference guide buffers for reprojection. Structured
  // clone keeps those buffers valid when this frame is displayed elsewhere.
  worker.postMessage({
    id,
    api: device.api,
    viewKey,
    sourceKey,
    rgb,
    width,
    height,
    history: stats.historyLength,
    accepted: stats.accepted,
    elapsed: stats.totalMs,
    spp: film.spp,
    raw: film.radiance,
    radiance: restored.radiance,
    depth: film.depth,
    emission: film.emission,
    paths: film.paths,
    key: film.key,
    time: frame.time,
  })
}

self.onmessage = ({ data }: { data: Command | { cancel: true } | { close: true } }) => {
  const stamp = ++generation
  if ('cancel' in data) return
  if ('close' in data) {
    void queue.finally(async () => {
      if (active) {
        await active.device.dispose()
        active.hardware.dispose()
      }
      worker.postMessage({ closed: true })
    })
    return
  }
  queue = queue
    .then(() => draw(data, stamp))
    .catch((error) => {
      // A cancelled render may have checkpointed one or more tiles.
      committed = undefined
      prefix = undefined
      if (stamp === generation) worker.postMessage({ id: data.id, error: String(error) })
    })
}
