import type { BufferDescription, DeviceBuffer } from '../types'
import { DeviceFault } from '../shared/fault'
import { Handle } from '../shared/handle'
import { alignTo } from '../shared/size'
import { bufferTextureWidth } from '../../shader/view'
import type { GL } from './context'
import { must } from './fault'
import type { State } from './state'

type Table = Readonly<{
  handle: WebGLTexture
  framebuffer: WebGLFramebuffer
  width: number
}>
/** One buffer can exist in several places, because WebGL has no storage buffers and keeps
 * index buffers apart from all others. A write reaches every place. */
type Places = Readonly<{
  vertex: WebGLBuffer | null
  index: WebGLBuffer | null
  /** RGBA32UI texels, addressed as `bufferTextureWidth` describes. */
  table: Table | null
  /** Arguments of indirect draws, which become direct draws here. */
  host: Uint8Array | null
}>
export class GpuBuffer extends Handle implements DeviceBuffer {
  constructor(
    owner: object,
    id: number,
    readonly description: BufferDescription,
    readonly at: Places,
  ) {
    super(owner, id, description.label)
  }
}

export const gpuBuffer = (buffer: DeviceBuffer) => buffer as GpuBuffer

const texel = 16

/** Splits a run of texels into rectangles: the rest of a row, full rows, and a last row. */
function* rectangles(first: number, count: number, width: number) {
  for (let at = first; at < first + count;) {
    const x = at % width
    const left = first + count - at
    const rows = x || left < width ? 1 : Math.floor(left / width)
    const columns = Math.min(width - x, left)
    yield { x, y: Math.floor(at / width), width: columns, height: rows, skipped: at - first }
    at += columns * rows
  }
}

export class Buffers {
  private readonly all = new Set<GpuBuffer>()
  private next = 1

  constructor(
    private readonly owner: object,
    private readonly gl: GL,
    private readonly state: State,
  ) {}

  get count() {
    return this.all.size
  }

  create(description: BufferDescription): GpuBuffer {
    const { label, bytes, usage } = description
    must(usage.length, 'bufferUsage', [label, 'usage'], 'A buffer needs at least one usage')
    const buffer = new GpuBuffer(this.owner, this.next++, description, {
      vertex: usage.includes('vertex') ? this.allocate(this.gl.ARRAY_BUFFER, bytes) : null,
      index: usage.includes('index') ? this.allocate(this.gl.ELEMENT_ARRAY_BUFFER, bytes) : null,
      table: usage.includes('storage') ? this.createTable(label, bytes) : null,
      host: usage.includes('indirect') ? new Uint8Array(bytes) : null,
    })
    this.all.add(buffer)
    return buffer
  }

  /** The first target decides for good whether WebGL treats the buffer as indices. */
  private allocate(target: number, bytes: number): WebGLBuffer {
    const { gl } = this
    this.state.vertexArray(null)
    const buffer = gl.createBuffer()
    must(buffer, 'allocation', ['buffer'], 'WebGL could not create a buffer')
    gl.bindBuffer(target, buffer)
    gl.bufferData(target, bytes, gl.DYNAMIC_DRAW)
    gl.bindBuffer(target, null)
    return buffer
  }

  private createTable(label: string, bytes: number): Table {
    const { gl, state } = this
    const texels = Math.ceil(bytes / texel)
    // A single row can be shorter than the agreed width without changing any address.
    const width = Math.min(texels, bufferTextureWidth)
    const handle = gl.createTexture()
    const framebuffer = gl.createFramebuffer()
    must(handle && framebuffer, 'allocation', [label], 'WebGL could not create a buffer texture')
    state.texture(state.scratch, gl.TEXTURE_2D, handle, true)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, width, Math.ceil(texels / width))
    state.framebuffer('read', framebuffer)
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, handle, 0)
    return { handle, framebuffer, width }
  }

  write(buffer: GpuBuffer, offset: number, data: ArrayBufferView) {
    if (!data.byteLength) return
    const { gl } = this
    const source = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
    buffer.at.host?.set(source, offset)
    for (const place of [buffer.at.vertex, buffer.at.index])
      if (place) {
        // This target neither changes the kind of a buffer nor belongs to a vertex array.
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, place)
        gl.bufferSubData(gl.COPY_WRITE_BUFFER, offset, source)
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, null)
      }
    if (buffer.at.table) this.writeTable(buffer.at.table, buffer.description.bytes, offset, source)
  }

  private writeTable(table: Table, size: number, offset: number, source: Uint8Array<ArrayBuffer>) {
    let end = offset + source.length
    let data = source
    // Nobody reads past the end of the buffer, so its last texel may be padded freely.
    if (end === size && end % texel) {
      data = new Uint8Array(alignTo(end, texel) - offset)
      data.set(source)
      end = offset + data.length
    }
    const part = (from: number, to: number) => data.subarray(from - offset, to - offset)
    const from = Math.min(alignTo(offset, texel), end)
    const to = Math.max(from, end - (end % texel))
    if (offset < from) this.patchTexel(table, offset, part(offset, from))
    if (to < end) this.patchTexel(table, to, part(to, end))
    if (from >= to) return
    const { gl, state } = this
    const middle = part(from, to)
    const words =
      middle.byteOffset % 4 === 0
        ? new Uint32Array(middle.buffer, middle.byteOffset, middle.length / 4)
        : new Uint32Array(middle.slice().buffer)
    state.texture(state.scratch, gl.TEXTURE_2D, table.handle, true)
    for (const { x, y, width, height, skipped } of rectangles(
      from / texel,
      middle.length / texel,
      table.width,
    ))
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        x,
        y,
        width,
        height,
        gl.RGBA_INTEGER,
        gl.UNSIGNED_INT,
        words,
        skipped * 4,
      )
  }

  /** Changes some words of one texel. The GPU merges them, so nothing waits. */
  private patchTexel(table: Table, offset: number, data: Uint8Array<ArrayBuffer>) {
    const { gl } = this
    const at = Math.floor(offset / texel)
    const merged = this.pack(table, at, 1)
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, merged)
    gl.bufferSubData(gl.COPY_WRITE_BUFFER, offset % texel, data)
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null)
    this.unpack(table, at, 1, merged, 0)
    gl.deleteBuffer(merged)
  }

  /** Copies texels of a table into a new buffer. */
  private pack(table: Table, first: number, count: number): WebGLBuffer {
    const { gl, state } = this
    const buffer = gl.createBuffer()
    must(buffer, 'allocation', ['buffer'], 'WebGL could not create a buffer')
    state.framebuffer('read', table.framebuffer)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, count * texel, gl.STREAM_COPY)
    for (const { x, y, width, height, skipped } of rectangles(first, count, table.width))
      gl.readPixels(x, y, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_INT, skipped * texel)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    return buffer
  }

  private unpack(table: Table, first: number, count: number, buffer: WebGLBuffer, offset: number) {
    const { gl, state } = this
    state.texture(state.scratch, gl.TEXTURE_2D, table.handle, true)
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer)
    for (const { x, y, width, height, skipped } of rectangles(first, count, table.width))
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        x,
        y,
        width,
        height,
        gl.RGBA_INTEGER,
        gl.UNSIGNED_INT,
        offset + skipped * texel,
      )
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
  }

  private transfer(from: WebGLBuffer, to: WebGLBuffer, bytes: number) {
    const { gl } = this
    gl.bindBuffer(gl.COPY_READ_BUFFER, from)
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, to)
    gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, bytes)
    gl.bindBuffer(gl.COPY_READ_BUFFER, null)
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null)
  }

  copy(from: GpuBuffer, to: GpuBuffer, bytes: number) {
    if (from.at.host) return this.write(to, 0, from.at.host.subarray(0, bytes))
    const path = [to.description.label, 'copy']
    const context = { from: from.description.usage, to: to.description.usage }
    must(
      !to.at.host,
      'bufferCopy',
      path,
      'WebGL 2 draws indirectly from a copy that the host wrote, so the source must be one too',
      context,
    )
    must(
      (!to.at.index || from.at.index) &&
        (from.at.vertex || from.at.table || (!to.at.vertex && !to.at.table)),
      'bufferCopy',
      path,
      'WebGL 2 cannot copy between index buffers and other buffers',
      context,
    )
    if (to.at.index) this.transfer(from.at.index!, to.at.index, bytes)
    if (!to.at.vertex && !to.at.table) return
    const packed = from.at.vertex ? null : this.pack(from.at.table!, 0, Math.ceil(bytes / texel))
    const source = from.at.vertex ?? packed!
    if (to.at.vertex) this.transfer(source, to.at.vertex, bytes)
    if (to.at.table) {
      const whole = Math.floor(bytes / texel)
      if (whole) this.unpack(to.at.table, 0, whole, source, 0)
      const rest = bytes % texel
      if (rest) {
        const { gl } = this
        const merged = this.pack(to.at.table, whole, 1)
        gl.bindBuffer(gl.COPY_READ_BUFFER, source)
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, merged)
        gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, whole * texel, 0, rest)
        gl.bindBuffer(gl.COPY_READ_BUFFER, null)
        gl.bindBuffer(gl.COPY_WRITE_BUFFER, null)
        this.unpack(to.at.table, whole, 1, merged, 0)
        gl.deleteBuffer(merged)
      }
    }
    if (packed) this.gl.deleteBuffer(packed)
  }

  /** Copies the content for a later `getBufferSubData`. The caller deletes the copy. */
  stage(buffer: GpuBuffer): WebGLBuffer {
    const { gl } = this
    const { bytes, label } = buffer.description
    if (buffer.at.table && !buffer.at.vertex)
      return this.pack(buffer.at.table, 0, Math.ceil(bytes / texel))
    const source = buffer.at.vertex ?? buffer.at.index
    if (!source)
      throw new DeviceFault('bufferUsage', [label, 'read'], 'The buffer has nothing to read from')
    const copy = this.allocate(buffer.at.vertex ? gl.ARRAY_BUFFER : gl.ELEMENT_ARRAY_BUFFER, bytes)
    this.transfer(source, copy, bytes)
    return copy
  }

  release(buffer: GpuBuffer) {
    if (!this.all.delete(buffer)) return
    buffer.alive = false
    const { gl, state } = this
    gl.deleteBuffer(buffer.at.vertex)
    gl.deleteBuffer(buffer.at.index)
    if (buffer.at.table) {
      state.forgetFramebuffer(buffer.at.table.framebuffer)
      gl.deleteFramebuffer(buffer.at.table.framebuffer)
      state.forgetTexture(buffer.at.table.handle)
      gl.deleteTexture(buffer.at.table.handle)
    }
  }

  dispose() {
    for (const buffer of [...this.all]) this.release(buffer)
  }
}
