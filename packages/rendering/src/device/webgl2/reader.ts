import type { Pixels, Rect, Target } from '../types'
import { DeviceFault } from '../shared/fault'
import { formatInfo } from '../shared/formats'
import { decodePixels, wordPixels } from '../shared/pixels'
import type { Buffers, GpuBuffer } from './buffers'
import type { GL } from './context'
import { must } from './fault'
import type { Painter } from './painter'
import type { State } from './state'
import type { Textures } from './textures'

type Waiting = Readonly<{ sync: WebGLSync; done: () => void; fail: (error: unknown) => void }>

/** Fences, and the readbacks that wait for them. */
export class Reader {
  private waiting: Waiting[] = []
  private polling = false

  constructor(
    private readonly gl: GL,
    private readonly state: State,
    private readonly textures: Textures,
    private readonly buffers: Buffers,
    private readonly painter: Painter,
  ) {}

  /** Calls back when the GPU has finished everything that was submitted so far. */
  after(done: () => void, fail: (error: unknown) => void) {
    const { gl } = this
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!sync) return fail(new DeviceFault('deviceLost', ['device'], 'WebGL could not create a fence'))
    gl.flush()
    this.waiting.push({ sync, done, fail })
    this.schedule()
  }

  private schedule() {
    if (this.polling) return
    this.polling = true
    // The state of a fence only changes between tasks, so there is nothing to spin on.
    setTimeout(() => {
      this.polling = false
      this.poll()
      if (this.waiting.length) this.schedule()
    }, 1)
  }

  poll() {
    const { gl } = this
    while (this.waiting.length) {
      const [first] = this.waiting as [Waiting]
      // Fences finish in order.
      if (gl.getSyncParameter(first.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return
      this.waiting.shift()
      gl.deleteSync(first.sync)
      first.done()
    }
  }

  abandon(error: unknown) {
    const { waiting } = this
    this.waiting = []
    for (const { fail } of waiting) fail(error)
  }

  private fetch(
    copy: WebGLBuffer,
    bytes: number,
    decode: (data: Uint8Array) => Pixels,
    resolve: (pixels: Pixels) => void,
    reject: (error: unknown) => void,
  ) {
    const { gl } = this
    this.after(() => {
      const data = new Uint8Array(bytes)
      gl.bindBuffer(gl.COPY_READ_BUFFER, copy)
      gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, data)
      gl.bindBuffer(gl.COPY_READ_BUFFER, null)
      gl.deleteBuffer(copy)
      resolve(decode(data))
    }, reject)
  }

  buffer(from: GpuBuffer, resolve: (pixels: Pixels) => void, reject: (error: unknown) => void) {
    // The host copy is exact, but it still arrives later, like every other readback.
    if (from.at.host) {
      const pixels = wordPixels(from.at.host)
      return this.after(() => resolve(pixels), reject)
    }
    this.fetch(this.buffers.stage(from), from.description.bytes, wordPixels, resolve, reject)
  }

  texture(
    from: Target,
    region: Rect,
    resolve: (pixels: Pixels) => void,
    reject: (error: unknown) => void,
  ) {
    const { gl, state } = this
    const { width, height } = region
    const { format } = from.texture.description
    const { kind, encoding } = formatInfo[format]
    // WebGL widens every colour to four channels by the same rule as `decodePixels`.
    const [layout, type, as] =
      kind === 'depth'
        ? ([gl.RED_INTEGER, gl.UNSIGNED_INT, 'depth32float'] as const)
        : kind === 'uint'
          ? ([gl.RGBA_INTEGER, gl.UNSIGNED_INT, 'rgba32uint'] as const)
          : encoding === 'unorm10a2'
            ? ([gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, 'rgb10a2unorm'] as const)
            : encoding === 'half' || encoding === 'float'
              ? ([gl.RGBA, gl.FLOAT, 'rgba32float'] as const)
              : encoding === 'srgb8'
                ? ([gl.RGBA, gl.UNSIGNED_BYTE, 'rgba8unorm-srgb'] as const)
                : ([gl.RGBA, gl.UNSIGNED_BYTE, 'rgba8unorm'] as const)
    const words = kind === 'depth' ? this.painter.depthWords(from, region) : null
    const target = words ? { texture: words, mip: 0, layer: 0 } : from
    state.framebuffer('read', this.textures.framebuffer([target]))
    const { x, y } = words ? { x: 0, y: 0 } : region
    const [readLayout, readBytes] =
      layout === gl.RED_INTEGER
        ? ([gl.RGBA_INTEGER, 16] as const)
        : ([layout, formatInfo[as].bytes] as const)
    const bytes = width * height * readBytes
    const copy = gl.createBuffer()
    must(copy, 'allocation', ['read'], 'WebGL could not create a buffer')
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, copy)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
    gl.readPixels(x, y, width, height, readLayout, type, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    if (words) this.textures.release(words)
    const decode = (data: Uint8Array): Pixels => {
      if (kind !== 'depth') return decodePixels(as, data, width, height)
      const all = new Float32Array(data.buffer)
      const depth = Float32Array.from({ length: width * height }, (_, i) => all[i * 4]!)
      return { width, height, channels: 1, data: depth }
    }
    this.fetch(copy, bytes, decode, resolve, reject)
  }
}
