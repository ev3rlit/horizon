import type { TimingObservation } from '../types'
import type { Capabilities, Capability, Format } from '../../ir/types'
import { bufferTextureWidth } from '../../shader/view'
import { formatInfo } from '../shared/formats'
import { must } from './fault'
import { glFormats } from './formats'

export type GL = WebGL2RenderingContext
export type Canvas = HTMLCanvasElement | OffscreenCanvas

export type WebGL2Options = Readonly<{
  /** Where `present` shows textures. Without one the device only renders offscreen. */
  canvas?: Canvas
  powerPreference?: WebGLPowerPreference
  /** Asks WebGL for errors after every operation and throws them from the call at fault.
   * Asking stalls the GPU, so it is off by default. */
  debug?: boolean
  /** Measures passes when the browser can. On by default. */
  timing?: boolean
  /** Reports whole submissions instead of alternating whole and per-pass queries.
   * Poll `Device.timing()` to drain pending reports without submitting more work. */
  onTiming?: (observation: TimingObservation) => void
  /** Maximum pending GPU timing submissions (1–64, default 4).
   * Bounds diagnostic storage only. Rendering never waits for a query slot. */
  timingCapacity?: number
  /** Extensions to treat as missing, to check how content behaves on weaker devices. */
  without?: readonly string[]
}>

/** Not in the DOM library of TypeScript yet. */
type ClipControl = Readonly<{
  LOWER_LEFT_EXT: number
  ZERO_TO_ONE_EXT: number
  clipControlEXT(origin: number, depth: number): void
}>
type ProvokingVertex = Readonly<{
  FIRST_VERTEX_CONVENTION_WEBGL: number
  provokingVertexWEBGL(mode: number): void
}>
type Anisotropic = Readonly<{
  TEXTURE_MAX_ANISOTROPY_EXT: number
  MAX_TEXTURE_MAX_ANISOTROPY_EXT: number
}>
export type TimerQuery = Readonly<{
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
  QUERY_COUNTER_BITS_EXT: number
}>

export type Extensions = Readonly<{
  clip: ClipControl | null
  provoking: ProvokingVertex | null
  timer: TimerQuery | null
  multiDraw: WEBGL_multi_draw | null
  parallel: KHR_parallel_shader_compile | null
  indexedBlend: OES_draw_buffers_indexed | null
  anisotropic: Anisotropic | null
  maxAnisotropy: number
}>

export const createCanvas = (): Canvas =>
  typeof OffscreenCanvas === 'undefined'
    ? Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    : new OffscreenCanvas(1, 1)

const restored = (canvas: Canvas) =>
  new Promise<boolean>((resolve) => {
    const done = () => resolve(true)
    canvas.addEventListener('webglcontextrestored', done, { once: true })
    setTimeout(() => {
      canvas.removeEventListener('webglcontextrestored', done)
      resolve(false)
    }, 5000)
  })

export async function openContext(canvas: Canvas, powerPreference: WebGLPowerPreference): Promise<GL> {
  const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference,
  }) as GL | null
  must(gl, 'unavailable', ['webgl2'], 'This browser gave no WebGL 2 context for the canvas')
  // A canvas keeps its context for life. After a loss the browser revives the same one.
  if (gl.isContextLost())
    must(
      (await restored(canvas)) && !gl.isContextLost(),
      'deviceLost',
      ['webgl2'],
      'The WebGL 2 context of the canvas was lost and has not come back',
    )
  return gl
}

const counterBits = (gl: GL, timer: TimerQuery) =>
  Number(gl.getQuery(timer.TIME_ELAPSED_EXT, timer.QUERY_COUNTER_BITS_EXT) ?? 0)

/** Asks the driver what it can do. A format counts as renderable only when a framebuffer
 * with it is complete, whatever the extensions promise. */
export function probe(gl: GL, options: WebGL2Options) {
  const extension = <T>(name: string) =>
    options.without?.includes(name) ? null : (gl.getExtension(name) as T | null)
  const floatColor = extension('EXT_color_buffer_float')
  const halfColor = floatColor ?? extension('EXT_color_buffer_half_float')
  const floatFilter = Boolean(extension('OES_texture_float_linear'))
  const floatBlend = Boolean(floatColor && extension('EXT_float_blend'))
  const timer =
    options.timing === false ? null : extension<TimerQuery>('EXT_disjoint_timer_query_webgl2')
  const anisotropic = extension<Anisotropic>('EXT_texture_filter_anisotropic')
  const extensions: Extensions = {
    clip: extension('EXT_clip_control'),
    provoking: extension('WEBGL_provoking_vertex'),
    // Some browsers expose the extension with a counter of zero bits, which never counts.
    timer: timer && counterBits(gl, timer) > 0 ? timer : null,
    multiDraw: extension('WEBGL_multi_draw'),
    parallel: extension('KHR_parallel_shader_compile'),
    indexedBlend: extension('OES_draw_buffers_indexed'),
    anisotropic,
    maxAnisotropy: anisotropic
      ? (gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number)
      : 1,
  }

  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  const complete = (format: Format) => {
    const [internal] = glFormats[format]
    const { kind } = formatInfo[format]
    const texture = gl.createTexture()
    const point = kind === 'depth' ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl[internal] as number, 4, 4)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, texture, 0)
    const result = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, null, 0)
    gl.deleteTexture(texture)
    return result
  }
  const support = (format: Format) => {
    const { kind, encoding } = formatInfo[format]
    const full = kind === 'float' && encoding === 'float'
    // A canvas may have enabled an extension before, so one that is off is judged here too.
    const allowed = full ? floatColor : encoding === 'half' ? halfColor : true
    const render = Boolean(allowed) && complete(format)
    return {
      render,
      blend: render && kind === 'float' && (!full || floatBlend),
      filter: kind === 'float' && (!full || floatFilter),
      store: false,
    }
  }
  const table = Object.fromEntries(
    (Object.keys(glFormats) as Format[]).map((format) => [format, support(format)]),
  ) as Capabilities['formats']
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.deleteFramebuffer(framebuffer)

  const limit = (name: keyof GL) => gl.getParameter(gl[name] as number) as number
  const units = Math.min(limit('MAX_TEXTURE_IMAGE_UNITS'), limit('MAX_VERTEX_TEXTURE_IMAGE_UNITS'))
  const textureSize = limit('MAX_TEXTURE_SIZE')
  const colorAttachments = Math.min(limit('MAX_COLOR_ATTACHMENTS'), limit('MAX_DRAW_BUFFERS'))
  // `indirect` stays out: arguments written by the GPU cannot be read here. Draws whose
  // arguments the host wrote work without it.
  const supports: Capability[] = []
  if (extensions.timer) supports.push('timestamps')
  if (extensions.clip) supports.push('reversedDepth')
  if (floatFilter) supports.push('floatFilter')
  if (floatBlend) supports.push('floatBlend')
  if (extensions.multiDraw) supports.push('multiDraw')
  const capabilities: Capabilities = {
    backend: 'webgl2',
    supports,
    limits: {
      textureSize,
      textureSize3d: limit('MAX_3D_TEXTURE_SIZE'),
      textureLayers: limit('MAX_ARRAY_TEXTURE_LAYERS'),
      // Textures and read-only buffers share these units, and a texture that is read with
      // two samplers takes two. `createPipeline` checks the sum.
      sampledTextures: units,
      samplers: units,
      storageBuffers: units,
      storageTextures: 0,
      uniformBytes: limit('MAX_UNIFORM_BLOCK_SIZE'),
      storageBytes: Math.min(bufferTextureWidth, textureSize) * textureSize * 16,
      colorAttachments,
      // WebGL has no such limit, so this is the most the attachments can add up to.
      colorBytes: colorAttachments * 16,
    },
    formats: table,
  }
  return { extensions, capabilities }
}
