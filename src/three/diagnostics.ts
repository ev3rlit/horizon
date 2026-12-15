import { queueTimer } from './queue-timer'
import {
  WebGPUCoordinateSystem,
  type WebGPURenderer,
  type Material,
  type Mesh,
  type Camera,
  type Scene,
} from 'three/webgpu'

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
  readonly timestampQueryPool: { render: { dispose(): void } | null }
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
    maxAttachments = gl.getParameter(gl.MAX_COLOR_ATTACHMENTS)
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

// Sample a single submission at a time. Resolve outside the regular frame loop.
// More than one in-flight readback can cause the Three query pool to return stale results.
export class GpuTimer {
  private busy = false
  private span?: ReturnType<typeof queueTimer>
  constructor(
    private gpu: WebGPURenderer,
    readonly supported: boolean,
    private lost: AbortSignal,
  ) {
    // In r187 WebGLTimestampQueryPool checks availability on a timeout
    // until the pool is disposed. A lost context can never answer the
    // query. Stop polling even if the user keeps an unsaved Studio open.
    const backend = details(gpu)
    if (supported && !backend.device)
      lost.addEventListener('abort', () => backend.timestampQueryPool.render?.dispose(), { once: true })
  }
  async sample(draw: () => void) {
    this.lost.throwIfAborted()
    if (!this.supported || this.busy) {
      draw()
      return null
    }
    this.busy = true
    const backend = details(this.gpu)
    try {
      if (backend.device) {
        this.span ??= queueTimer(backend.device)
        const ms = await this.span.sample(draw)
        return this.lost.aborted ? null : ms
      }
      backend.trackTimestamp = true
      let result
      try {
        draw()
        result = this.gpu.resolveTimestampsAsync()
      } finally {
        backend.trackTimestamp = false
      }
      const ms = await result
      return !this.lost.aborted && ms !== undefined && Number.isFinite(ms) && ms > 0 ? ms : null
    } finally {
      this.busy = false
    }
  }
  dispose() {
    this.span?.dispose()
    this.span = undefined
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
