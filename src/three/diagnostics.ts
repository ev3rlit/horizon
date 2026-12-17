import {
  WebGPUCoordinateSystem,
  InspectorBase,
  type RenderTarget,
  type WebGPURenderer,
  type Material,
  type Mesh,
  type Camera,
  type Scene,
} from 'three/webgpu'

interface TimestampPool {
  currentQueryIndex?: number
  queryOffsets?: ReadonlyMap<string, number>
  resolveBuffer?: GPUBuffer
}

// This is the only place that accesses Three r187's private backend fields.
// Inspect the actual device. A second requestAdapter() could select another GPU.
interface BackendDetails {
  device?: GPUDevice
  createNodeBuilder(
    object: Mesh,
    renderer: WebGPURenderer,
  ): {
    scene: Scene
    camera: Camera
    context: { material: Material }
    vertexShader: string
    fragmentShader: string
    build(): void
  }
  trackTimestamp: boolean
  readonly timestampQueryPool: {
    render: TimestampPool | null
    compute: TimestampPool | null
  }
  readonly hasTimestamp: boolean
}
const details = (gpu: WebGPURenderer) => gpu.backend as unknown as BackendDetails

// WebGPU adapter objects stay at the backend boundary. Error scopes are used
// only for Studio shader changes in the development host.
export function shaderDevice(gpu: WebGPURenderer) {
  return details(gpu).device
}
// These opaque NodeMaterials carry their own TSL lights, fog and shadow
// graph. Build their two source strings without installing a render object
// or letting Three silently substitute the default material after an error.
export function programSources(gpu: WebGPURenderer, scene: Scene, camera: Camera, object: Mesh) {
  if (Array.isArray(object.material)) throw new Error('한 메시에는 단일 재질이 필요합니다.')
  const builder = details(gpu).createNodeBuilder(object, gpu)
  builder.scene = scene
  builder.camera = camera
  builder.context.material = object.material
  builder.build()
  return { vertex: builder.vertexShader, fragment: builder.fragmentShader }
}

export function diagnostics(gpu: WebGPURenderer, forceWebGL: boolean) {
  const api = gpu.coordinateSystem === WebGPUCoordinateSystem ? 'WebGPU' : 'WebGL 2'
  const backend = details(gpu)
  const device = backend.device
  let name: string
  let maxTexture: number
  let maxAttachments: number
  let timestamp: boolean
  let features: string[]
  let fallback = false
  if (device) {
    const info = device.adapterInfo
    name = [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean).join(' ')
    fallback = !!info?.isFallbackAdapter
    maxTexture = device.limits.maxTextureDimension2D
    maxAttachments = device.limits.maxColorAttachments
    timestamp = device.features.has('timestamp-query')
    features = Array.from(device.features).sort()
  } else {
    const gl = gpu.getContext() as WebGL2RenderingContext
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    name = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
    maxTexture = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    )
    maxAttachments = Math.min(
      gl.getParameter(gl.MAX_COLOR_ATTACHMENTS),
      gl.getParameter(gl.MAX_DRAW_BUFFERS),
    )
    timestamp = backend.hasTimestamp
    features = gl.getSupportedExtensions()?.sort() ?? []
  }
  const software = /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(name)
  return {
    api,
    reversedDepth: gpu.reversedDepthBuffer,
    name: name || '기기 이름 비공개',
    software,
    fallback,
    timestamp,
    maxTexture,
    maxAttachments,
    maxAttachmentBytes: device?.limits.maxColorAttachmentBytesPerSample ?? maxAttachments * 8,
    floatTarget: !!device || features.includes('EXT_color_buffer_float'),
    features,
    samples: gpu.samples,
    webgpu: device
      ? '사용 중'
      : forceWebGL
        ? '명시적 WebGL 선택'
        : navigator.gpu
          ? '초기화 실패'
          : 'API 없음',
    compute: !!device,
    dpr: window.devicePixelRatio,
  }
}

// Some GPUs overlap vertex and fragment work for several passes. WebGPU
// timestamps are absolute nanoseconds. Keep the subtraction in bigint and
// report the interval covered by the frame, including gaps between passes.
export function renderWindow(times: BigUint64Array) {
  if (!times.length || times.length % 2) return null
  let begin = times[0],
    end = begin
  for (let i = 0; i < times.length; i += 2) {
    if (!times[i] || times[i + 1] < times[i]) return null
    if (times[i] < begin) begin = times[i]
    if (times[i + 1] > end) end = times[i + 1]
  }
  if (end === begin) return null
  const ms = (t: bigint) => Number(t - begin) / 1e6
  const spans = Array.from({ length: times.length / 2 }, (_, i) => [
    ms(times[i * 2]),
    ms(times[i * 2 + 1]),
  ])
  return { ms: ms(end), spans }
}

// Within one label count overlapping intervals once. Different labels can
// also overlap, so never add these values to obtain the frame duration.
export function passTimings(sample: ReturnType<typeof renderWindow>, labels?: readonly string[]) {
  if (!sample || labels?.length !== sample.spans.length) return []
  const byName = new Map<string, number[][]>()
  for (let i = 0; i < labels.length; i++) {
    const list = byName.get(labels[i]) ?? []
    list.push(sample.spans[i])
    byName.set(labels[i], list)
  }
  return Array.from(byName, ([name, spans]) => {
    let ms = 0,
      end = 0
    for (const [a, b] of spans.sort((a, b) => a[0] - b[0])) {
      ms += Math.max(0, b - Math.max(a, end))
      end = Math.max(end, b)
    }
    return { name, count: spans.length, ms }
  }).sort((a, b) => b.ms - a.ms)
}

// TypeScript 7.0 ships the flag types but omits the WebGPU flag namespaces.
declare const GPUBufferUsage: {
  readonly COPY_DST: GPUBufferUsageFlags
  readonly MAP_READ: GPUBufferUsageFlags
}
declare const GPUMapMode: { readonly READ: GPUMapModeFlags }

// r187 has already resolved these endpoints to a COPY_SRC buffer. Reading
// it once more avoids patching WebGPU prototypes or replacing Three's pool.
// Only the occasional HUD sample pays this cost. Ordinary draws do not.
// The two pools use the same device timebase. Combining their absolute
// endpoints avoids dropping a growth dispatch or double-counting overlap.
async function readWindow(device: GPUDevice, pools: { source?: GPUBuffer; count: number }[]) {
  const size = pools.reduce((sum, p) => sum + 8 * p.count, 0)
  if (!size || pools.some((p) => p.count && (!p.source || p.source.size < 8 * p.count))) return null
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
  try {
    const encoder = device.createCommandEncoder()
    let offset = 0
    for (const { source, count } of pools)
      if (source && count) {
        encoder.copyBufferToBuffer(source, 0, buffer, offset, count * 8)
        offset += count * 8
      }
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    return renderWindow(new BigUint64Array(buffer.getMappedRange()))
  } finally {
    buffer.destroy()
  }
}

// Shadow maps and mirrors can start while a main pass is being prepared.
// Join the inspector UID to the actual query offset, never the callback order.
class PassNames extends InspectorBase {
  private names = new Map<string, string>()
  override beginCompute(uid: string, node: Parameters<InspectorBase['beginCompute']>[1]) {
    if (Array.isArray(node) && node.length > 1) {
      this.names.set(
        uid,
        node[0]?.name?.startsWith('MeshletDrawingPipeline') ? 'meshlet batch' : 'compute batch',
      )
      return
    }
    const first = Array.isArray(node) ? node[0] : node
    this.names.set(
      uid,
      first?.name === 'Alpine root growth'
        ? 'growth'
        : first?.name?.replace('DrawingPipeline ', ' ') || 'compute',
    )
  }
  override beginRender(uid: string, scene: Scene, camera: Camera, target: RenderTarget | null) {
    // Occluder passes can have a depth attachment and no color texture.
    const name = target?.texture?.name
    if (target && !target.textures.length) {
      this.names.set(uid, 'depth-only')
      return
    }
    const label = scene.name?.startsWith('Bloom [')
      ? 'bloom'
      : name === 'reflection-sky' ||
          name === 'sky' ||
          name === 'river-refraction' ||
          name?.startsWith('depth-')
        ? name
        : name === 'opaque-hdr'
          ? target!.textures.length > 1
            ? 'opaque-mrt'
            : 'opaque-depth'
          : camera.name || (target ? 'other' : 'resolve')
    this.names.set(uid, label)
  }
  labels(pool: TimestampPool | null, count: number) {
    const names = Array<string>(count / 2).fill('unidentified')
    for (const [uid, offset] of pool?.queryOffsets ?? []) {
      const label = this.names.get(uid)
      if (label && offset >= 0 && offset < count) names[offset / 2] = label
    }
    return names
  }
}

// Per-pass elapsed queries on a tiled GPU can cover overlapping work. WebGL
// has no absolute endpoints to merge, so bracket the whole submission once.
async function glFrameTime(gl: WebGL2RenderingContext, draw: () => void, lost: AbortSignal) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const query = ext && !gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) && gl.createQuery()
  if (!query) {
    draw()
    return null
  }
  try {
    // Reading GPU_DISJOINT_EXT clears the flag from earlier work.
    gl.getParameter(ext.GPU_DISJOINT_EXT)
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    try {
      draw()
    } finally {
      gl.endQuery(ext.TIME_ELAPSED_EXT)
    }
    const deadline = performance.now() + 5000
    while (!lost.aborted && !gl.isContextLost() && performance.now() < deadline) {
      const ready = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null
      if (ready) {
        const ns = gl.getQueryParameter(query, gl.QUERY_RESULT)
        return Number.isFinite(ns) && ns > 0 ? ns / 1e6 : null
      }
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    return null
  } finally {
    gl.deleteQuery(query)
  }
}

// Sample a single submission at a time. Resolve outside the regular frame loop.
// More than one in-flight readback can cause the Three query pool to return stale results.
export class GpuTimer {
  private busy = false
  invalid = false
  window: ReturnType<typeof renderWindow> = null
  computePasses = 0
  labels?: string[]
  constructor(
    private gpu: WebGPURenderer,
    readonly supported: boolean,
    private lost: AbortSignal,
  ) {}
  async sample(draw: () => void, identify = false) {
    this.lost.throwIfAborted()
    if (!this.supported || this.busy) {
      draw()
      return null
    }
    this.busy = true
    this.invalid = false
    this.window = null
    this.computePasses = 0
    this.labels = undefined
    const sampledAt = performance.now()
    const backend = details(this.gpu)
    try {
      if (!backend.device) {
        const ms = await glFrameTime(this.gpu.getContext() as WebGL2RenderingContext, draw, this.lost)
        // A single ANGLE query on Metal can still report more time than
        // elapsed between starting the sample and receiving its result.
        this.invalid = ms === null || ms > performance.now() - sampledAt + 0.2
        return this.invalid ? null : ms
      }
      backend.trackTimestamp = true
      let result,
        count = 0,
        work = 0
      try {
        const previous = this.gpu.inspector
        const names = identify ? new PassNames() : undefined
        if (names) this.gpu.inspector = names
        try {
          draw()
        } finally {
          if (names) this.gpu.inspector = previous
        }
        count = backend.timestampQueryPool.render?.currentQueryIndex ?? 0
        work = backend.timestampQueryPool.compute?.currentQueryIndex ?? 0
        if (names)
          this.labels = [
            ...names.labels(backend.timestampQueryPool.compute, work),
            ...names.labels(backend.timestampQueryPool.render, count),
          ]
        result = Promise.all([
          this.gpu.resolveTimestampsAsync(),
          work ? this.gpu.resolveTimestampsAsync('compute') : undefined,
        ])
      } finally {
        backend.trackTimestamp = false
      }
      await result
      if (this.lost.aborted) return null
      const source = backend.timestampQueryPool.render?.resolveBuffer
      if (!source || !count) return null
      const sample = await readWindow(backend.device, [
        { source: backend.timestampQueryPool.compute?.resolveBuffer, count: work },
        { source, count },
      ])
      // Reject invalid or stale query data beyond clock precision.
      this.invalid = !sample || sample.ms > performance.now() - sampledAt + 0.2
      if (this.lost.aborted || !sample || this.invalid) return null
      this.computePasses = work / 2
      this.window = sample
      return sample.ms
    } catch (error) {
      if (this.lost.aborted) return null
      throw error
    } finally {
      this.busy = false
    }
  }
}

// Software GL PNG export only. On SwiftShader the final toBlob can block on
// both a pending viewport draw and the export. Even a single reference draw
// can lose the device. flush/finish did not separate those jobs in Chromium.
// A synchronous 1-pixel read completes earlier work without reading the
// multisampled HDR target. Restore both bindings before Three continues.
export function finishSoftwareBatch(gl: WebGL2RenderingContext) {
  const framebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
  const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    if (pack) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  } finally {
    if (pack) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer)
  }
}

// A benchmark can bound the number of frames in flight. Never wait in the
// interactive loop. This is a completion fence, not a presentation timestamp.
export async function submissionDone(gpu: WebGPURenderer) {
  const device = details(gpu).device
  if (device) return device.queue.onSubmittedWorkDone()
  const gl = gpu.getContext() as WebGL2RenderingContext
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (!fence) throw new Error('WebGL 펜스를 생성할 수 없습니다.')
  try {
    gl.flush()
    for (;;) {
      const status = gl.clientWaitSync(fence, 0, 0)
      if (status === gl.WAIT_FAILED) throw new Error('WebGL 펜스 대기에 실패했습니다.')
      if (status !== gl.TIMEOUT_EXPIRED) return
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  } finally {
    gl.deleteSync(fence)
  }
}
