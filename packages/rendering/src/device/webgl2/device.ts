import type { WebGL2Options } from './context'
import type { Capabilities } from '../../ir/types'
import type {
  Bound,
  BufferDescription,
  ComputeWork,
  Device,
  DeviceBuffer,
  DevicePipeline,
  DeviceTexture,
  Encoder,
  FrameTiming,
  PipelineDescription,
  Pixels,
  RasterWork,
  Rect,
  Target,
  TextureDescription,
} from '../types'
import { DeviceFault } from '../shared/fault'
import { attributeTypes, filterable, formatInfo, type AttributeType } from '../shared/formats'
import { Handle, ownHandle } from '../shared/handle'
import { alignTo, mipSize } from '../shared/size'
import { samplerClass } from '../shared/state'
import {
  checkBindings,
  checkBuffer,
  checkBufferCopy,
  checkBufferWrite,
  checkPipeline,
  checkPresent,
  checkRaster,
  checkRead,
  checkRegion,
  checkTexture,
  checkTextureCopy,
  checkTextureWrite,
  isTarget,
  recordBytes,
} from '../shared/validate'
import { Buffers, GpuBuffer, gpuBuffer } from './buffers'
import type { Canvas, Extensions, GL } from './context'
import { must } from './fault'
import { Programs, type GpuProgram } from './programs'
import { Painter } from './painter'
import { Reader } from './reader'
import { Samplers } from './samplers'
import { State } from './state'
import { GpuTexture, gpuTexture, Textures } from './textures'
import { Timer } from './timer'

class GpuPipeline extends Handle implements DevicePipeline {
  constructor(
    owner: object,
    id: number,
    readonly description: PipelineDescription,
    readonly program: GpuProgram,
    readonly mode: number,
  ) {
    super(owner, id, description.program.label)
  }
}
const gpuPipeline = (pipeline: DevicePipeline) => pipeline as GpuPipeline

type VertexArray = Readonly<{
  handle: WebGLVertexArrayObject
  pipeline: number
  buffers: readonly number[]
}>
type Batch = RasterWork['batches'][number]
/** A recorded command. `fail` tells whoever waits for its result that there is none. */
type Command = Readonly<{ label: string; run: () => void; fail?: (error: unknown) => void }>

type Parts = Readonly<{
  gl: GL
  canvas: Canvas
  /** Whether the device made the canvas and may take its context down. */
  owned: boolean
  debug: boolean
  onTiming?: WebGL2Options['onTiming']
  timingCapacity?: number
  extensions: Extensions
  capabilities: Capabilities
}>

/** Counters for tests and tools that watch for leaks. */
export type WebGL2Statistics = Readonly<{
  textures: number
  buffers: number
  programs: number
  framebuffers: number
  vertexArrays: number
}>
export interface WebGL2Device extends Device {
  readonly language: 'glsl'
  readonly gpu: WebGL2RenderingContext
  readonly statistics: WebGL2Statistics
}

/** Least size of a uniform range; std140 blocks are multiples of it. */
const vec4Bytes = 16

export class Backend implements WebGL2Device {
  readonly language = 'glsl'
  readonly capabilities: Capabilities
  readonly lost: Promise<string>
  readonly gpu: GL
  readonly state: State
  readonly timer: Timer
  readonly textures: Textures
  readonly buffers: Buffers
  readonly painter: Painter
  readonly reader: Reader
  readonly alignment: number
  readonly uniformBuffer: WebGLBuffer
  private readonly samplers: Samplers
  private readonly programs: Programs
  private readonly vertexArrays = new Map<string, VertexArray>()
  private readonly releases: (() => void)[] = []
  private staging: Uint8Array<ArrayBuffer> = new Uint8Array(1 << 16)
  private session: Recording | null = null
  private nextPipeline = 1
  private reason: string | null = null
  private markLost!: (reason: string) => void

  constructor(private readonly parts: Parts) {
    const { gl, extensions, capabilities, canvas } = parts
    this.gpu = gl
    this.capabilities = capabilities
    this.state = new State(gl, extensions)
    this.timer = new Timer(gl, extensions.timer, parts.onTiming, parts.timingCapacity)
    this.textures = new Textures(this, gl, this.state)
    this.buffers = new Buffers(this, gl, this.state)
    this.samplers = new Samplers(gl, extensions)
    // The last unit belongs to uploads.
    this.programs = new Programs(gl, this.state, extensions, this.state.scratch)
    this.painter = new Painter(gl, this.state, this.textures, this.samplers)
    this.reader = new Reader(gl, this.state, this.textures, this.buffers, this.painter)
    this.alignment = gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT) as number
    this.uniformBuffer = gl.createBuffer()!
    this.lost = new Promise((resolve) => (this.markLost = resolve))
    canvas.addEventListener('webglcontextlost', this.onLost as EventListener)
  }

  private readonly onLost = (event: Event) => {
    // Without this the browser never restores the context, and a new device on the same
    // canvas could not start.
    event.preventDefault()
    this.end((event as WebGLContextEvent).statusMessage || 'The WebGL context was lost')
  }
  private end(reason: string) {
    if (this.reason !== null) return
    this.reason = reason
    this.timer.lost()
    this.session?.abandon()
    this.reader.abandon(this.gone())
    this.markLost(reason)
  }
  gone = () => new DeviceFault('deviceLost', ['device'], this.reason ?? 'The device was lost')
  get shows() {
    return !this.parts.owned
  }
  get dead() {
    return this.reason !== null
  }
  assertAlive() {
    // The event about a loss comes later than the loss itself.
    if (!this.dead && this.gpu.isContextLost()) this.end('The WebGL context was lost')
    if (this.dead) throw this.gone()
  }

  /** Development only: `getError` waits for the GPU process. */
  verify(label: string) {
    if (!this.parts.debug || this.dead) return
    const { gpu: gl } = this
    const errors: string[] = []
    for (let code = gl.getError(); code && errors.length < 8; code = gl.getError()) {
      if (code === gl.CONTEXT_LOST_WEBGL) return
      const names = [
        'INVALID_ENUM',
        'INVALID_VALUE',
        'INVALID_OPERATION',
        'INVALID_FRAMEBUFFER_OPERATION',
        'OUT_OF_MEMORY',
      ] as const
      errors.push(names.find((name) => gl[name] === code) ?? String(code))
    }
    if (errors.length) throw new DeviceFault('gl', [label], `WebGL reports ${errors[0]}`, { errors })
  }

  textureOf(handle: DeviceTexture) {
    return ownHandle(this, handle, GpuTexture)
  }
  bufferOf(handle: DeviceBuffer) {
    return ownHandle(this, handle, GpuBuffer)
  }
  pipelineOf(handle: DevicePipeline) {
    return ownHandle(this, handle, GpuPipeline)
  }

  get statistics(): WebGL2Statistics {
    return {
      ...this.textures.count,
      buffers: this.buffers.count,
      programs: this.programs.count,
      vertexArrays: this.vertexArrays.size,
    }
  }

  createTexture(description: TextureDescription): DeviceTexture {
    this.assertAlive()
    checkTexture(description, this.capabilities)
    const texture = this.textures.create(description)
    this.verify(description.label)
    return texture
  }
  writeTexture(to: Target, region: Rect, data: ArrayBufferView): void {
    this.assertAlive()
    checkTextureWrite(to, region, data)
    const texture = this.textureOf(to.texture)
    if (this.session?.stagesUploads) {
      const target = { ...to },
        area = { ...region }
      return this.session.stageUpload(texture.label, data, (bytes) =>
        this.textures.write(target, area, bytes),
      )
    }
    this.session?.beforeWrite(texture)
    this.textures.write(to, region, data)
    this.verify(to.texture.description.label)
  }
  createBuffer(description: BufferDescription): DeviceBuffer {
    this.assertAlive()
    checkBuffer(description, this.capabilities)
    const buffer = this.buffers.create(description)
    this.verify(description.label)
    return buffer
  }
  writeBuffer(handle: DeviceBuffer, offset: number, data: ArrayBufferView): void {
    this.assertAlive()
    checkBufferWrite(handle, offset, data)
    const buffer = this.bufferOf(handle)
    if (this.session?.stagesUploads)
      return this.session.stageUpload(buffer.label, data, (bytes) =>
        this.buffers.write(buffer, offset, bytes),
      )
    this.session?.beforeWrite(buffer)
    this.buffers.write(buffer, offset, data)
    this.verify(buffer.label)
  }

  async createPipeline(description: PipelineDescription): Promise<DevicePipeline> {
    this.assertAlive()
    checkPipeline(description, this.capabilities, 'glsl')
    const { gpu: gl } = this
    const { targets, program } = description
    const raster = description.raster!
    const [first] = targets
    must(
      this.parts.extensions.indexedBlend || targets.every(({ blend }) => blend === first?.blend),
      'blend',
      [program.label, 'targets'],
      'This device blends all targets of a pass in the same way',
      { blend: targets.map(({ blend }) => blend ?? null) },
    )
    const locations = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number
    for (const { attributes } of raster.vertices)
      for (const { location } of attributes)
        must(
          location < locations,
          'vertexLayout',
          [program.label, 'vertices'],
          `This device has ${locations} vertex attributes`,
          { location },
        )
    const compiled = await this.programs.acquire(program)
    const modes = {
      triangles: gl.TRIANGLES,
      'triangle-strip': gl.TRIANGLE_STRIP,
      lines: gl.LINES,
      points: gl.POINTS,
    }
    if (this.dead) {
      this.programs.release(compiled)
      throw this.gone()
    }
    const id = this.nextPipeline++
    const pipeline = new GpuPipeline(this, id, description, compiled, modes[raster.topology])
    this.verify(program.label)
    return pipeline
  }

  release(resource: DeviceTexture | DeviceBuffer | DevicePipeline): void {
    if (!(resource instanceof Handle) || resource.owner !== this)
      throw new DeviceFault('foreignHandle', [], 'The resource belongs to another device')
    if (!resource.alive) return
    resource.alive = false
    // Recorded passes may still name the resource, so it lives until they have run.
    this.releases.push(() => {
      if (resource instanceof GpuTexture) return this.textures.release(resource)
      const { id } = resource
      if (resource instanceof GpuPipeline) {
        this.dropVertexArrays((item) => item.pipeline === id)
        return this.programs.release(resource.program)
      }
      this.dropVertexArrays((item) => item.buffers.includes(id))
      this.buffers.release(gpuBuffer(resource as DeviceBuffer))
    })
    if (!this.session) this.flushReleases()
  }
  flushReleases() {
    if (!this.dead) for (const release of this.releases.splice(0)) release()
  }
  private dropVertexArrays(matches: (item: VertexArray) => boolean) {
    for (const [key, item] of this.vertexArrays) {
      if (!matches(item)) continue
      this.state.forgetVertexArray(item.handle)
      this.gpu.deleteVertexArray(item.handle)
      this.vertexArrays.delete(key)
    }
  }

  resize(width: number, height: number): void {
    this.assertAlive()
    const most = this.capabilities.limits.textureSize
    must(
      [width, height].every((size) => Number.isInteger(size) && size > 0 && size <= most),
      'surfaceSize',
      ['canvas'],
      'The canvas needs a size the GPU supports',
      { size: [String(width), String(height)], limit: most },
    )
    const { canvas, owned } = this.parts
    // Setting the same size again would still clear the canvas.
    if (owned || (canvas.width === width && canvas.height === height)) return
    canvas.width = width
    canvas.height = height
  }

  measureGroup<T>(draw: () => T) {
    return this.timer.group(draw)
  }
  begin(frame: number): Encoder {
    this.assertAlive()
    this.reader.poll()
    this.session?.abandon()
    this.flushReleases()
    this.timer.begin(frame)
    return (this.session = new Recording(this, this.staging))
  }
  /** Takes the staging memory back, which may have grown. */
  finish(staging: Uint8Array<ArrayBuffer>) {
    this.staging = staging
    this.session = null
    this.flushReleases()
  }

  timing(): FrameTiming | null {
    return this.timer.result(!this.dead)
  }
  idle(): Promise<void> {
    if (this.dead) return Promise.resolve()
    // A lost device has no work left, so it is idle too.
    return new Promise((resolve) => this.reader.after(resolve, () => resolve()))
  }

  dispose(): void {
    const { gpu: gl, parts } = this
    parts.canvas.removeEventListener('webglcontextlost', this.onLost as EventListener)
    if (this.dead) return
    this.session?.abandon()
    this.flushReleases()
    this.dropVertexArrays(() => true)
    this.painter.dispose()
    this.programs.dispose()
    this.textures.dispose()
    this.buffers.dispose()
    this.samplers.dispose()
    this.timer.dispose()
    gl.deleteBuffer(this.uniformBuffer)
    this.end('disposed')
    // Browsers keep a few contexts only and take away the oldest, so ours goes at once.
    if (parts.owned) gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  // ------------------------------------------------------------------ passes

  /** Rejects what shared checks cannot know: rules that come from combined samplers. */
  checkUnits(program: GpuProgram, batch: Batch, path: readonly (string | number)[]) {
    const { bindings } = batch.pipeline.description.program
    program.units.forEach(({ source, sampler }) => {
      const bound = batch.bindings[source]!
      if (bound.kind !== 'texture') return
      const at = [...path, source]
      const { texture } = bound
      const { label, format } = texture.description
      if (sampler !== null) {
        const item = batch.bindings[sampler] as Extract<Bound, { kind: 'sampler' }>
        const kind = samplerClass(item.sampler)
        const binding = bindings[source]!
        must(
          (kind === 'compare') === (binding.kind === 'texture' && binding.sample === 'compare') &&
            (kind !== 'filter' || filterable(this.capabilities, format)),
          'sampler',
          at,
          `${label} cannot be read with a ${kind} sampler`,
          { texture: label, format, sampler: { ...item.sampler } },
        )
      }
    })
  }

  /** Chooses what each unit of a batch shows. WebGL cannot sample the depth target, and shows
   * only one range of mips of a texture at a time, so other ranges come from copies. */
  private views({ pipeline, bindings }: Batch, depth: RasterWork['depth']) {
    const views = gpuPipeline(pipeline).program.units.map(({ source }) => {
      const bound = bindings[source]!
      if (bound.kind !== 'texture') return null
      const texture = gpuTexture(bound.texture)
      const mip = texture.description.mips === 1 ? undefined : bound.mip
      const drawn = depth?.texture === texture && (mip === undefined || mip === depth.mip)
      return { texture: drawn ? this.textures.snapshot(texture) : texture, mip }
    })
    // The texture itself shows the range with the most texels, so that the copies are small.
    const shown = new Map<GpuTexture, number>()
    for (const view of views)
      if (view) shown.set(view.texture, Math.min(shown.get(view.texture) ?? Infinity, view.mip ?? -1))
    return views.map((view) =>
      !view || view.mip === undefined || view.mip === shown.get(view.texture)
        ? view
        : { texture: this.textures.mip(view.texture, view.mip), mip: 0 },
    )
  }

  runRaster(work: RasterWork, offsets: readonly number[], first: number) {
    const { gpu: gl, state, textures } = this
    const { colors, depth } = work
    for (const { texture } of colors) gpuTexture(texture).version++
    if (depth && (depth.write || depth.load === 'clear')) gpuTexture(depth.texture).version++
    // Copies come first, because they would interrupt the pass on tiled GPUs.
    const shown = work.batches.map((batch) => this.views(batch, depth))
    const target = textures.framebuffer(colors, depth)
    state.framebuffer('draw', target)
    this.loadTargets(work)

    let next = first
    for (const [index, batch] of work.batches.entries()) {
      const pipeline = gpuPipeline(batch.pipeline)
      const { program } = pipeline
      const raster = pipeline.description.raster!
      for (const [i, { unit, source, sampler }] of program.units.entries()) {
        const bound = batch.bindings[source]!
        const view = shown[index]![i]
        if (bound.kind === 'buffer') {
          state.texture(unit, gl.TEXTURE_2D, gpuBuffer(bound.buffer).at.table!.handle)
          state.sampler(unit, this.samplers.raw)
        } else if (view) {
          textures.bind(unit, view.texture, view.mip)
          const item = sampler === null ? null : batch.bindings[sampler]
          state.sampler(
            unit,
            item?.kind === 'sampler' ? this.samplers.get(item.sampler) : this.samplers.raw,
          )
        }
      }
      for (const { point, size } of program.blocks)
        state.uniform(point, this.uniformBuffer, offsets[next++]!, size)
      state.useProgram(program.handle)
      state.vertexArray(this.vertexArray(pipeline, batch))
      state.blend(pipeline.description.targets.map(({ blend }) => blend))
      state.depthTest(
        raster.depth
          ? {
              compare: raster.depth.compare ?? 'greater-equal',
              write: raster.depth.write ?? true,
              ...(raster.depth.bias && { bias: raster.depth.bias }),
            }
          : null,
      )
      state.culling(raster.cull)
      state.viewport(work.viewport)
      state.scissor(work.scissor ?? null)
      this.draw(pipeline, batch, work.label)
    }
  }

  /** Clears whole targets, whatever the viewport and scissor of the pass are. */
  private loadTargets({ colors, depth, scissor }: RasterWork) {
    const { gpu: gl, state } = this
    state.scissor(null)
    const some = colors[0] ?? depth!
    const [width, height] = mipSize(some.texture.description, some.mip)
    // Outside of the scissor lies what earlier frames drew, and that has to stay.
    const partial = scissor && (scissor.width < width || scissor.height < height)
    const discarded: number[] = []
    colors.forEach(({ load, clear, texture }, i) => {
      // ANGLE on Metal forgets every layer when one of them is discarded.
      const whole = !partial && texture.description.depth === 1
      if (load === 'discard' && whole) discarded.push(gl.COLOR_ATTACHMENT0 + i)
      if (load !== 'clear') return
      const value = clear ?? [0, 0, 0, 0]
      if (formatInfo[texture.description.format].kind === 'uint') gl.clearBufferuiv(gl.COLOR, i, value)
      else gl.clearBufferfv(gl.COLOR, i, value)
    })
    if (discarded.length) gl.invalidateFramebuffer(gl.DRAW_FRAMEBUFFER, discarded)
    if (depth?.load !== 'clear') return
    state.depthMask(true)
    gl.clearBufferfv(gl.DEPTH, 0, [depth.clear])
  }

  private vertexArray(pipeline: GpuPipeline, { vertices, indices }: Batch) {
    if (!vertices.length && !indices) return null
    const buffers = [...vertices, ...(indices ? [indices] : [])].map((buffer) => gpuBuffer(buffer).id)
    const key = `${pipeline.id}:${buffers.join()}`
    const known = this.vertexArrays.get(key)
    if (known) return known.handle
    const { gpu: gl, state } = this
    const handle = gl.createVertexArray()
    must(handle, 'allocation', [key], 'WebGL could not create a vertex array')
    state.vertexArray(handle)
    pipeline.description.raster!.vertices.forEach(({ stride, step, attributes }, slot) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gpuBuffer(vertices[slot]!).at.vertex)
      for (const { location, offset, type } of attributes) {
        const { base, components } = attributeTypes[type as AttributeType]
        gl.enableVertexAttribArray(location)
        if (base === 'float32')
          gl.vertexAttribPointer(location, components, gl.FLOAT, false, stride, offset)
        else {
          const kind = base === 'sint32' ? gl.INT : gl.UNSIGNED_INT
          gl.vertexAttribIPointer(location, components, kind, stride, offset)
        }
        gl.vertexAttribDivisor(location, step === 'instance' ? 1 : 0)
      }
    })
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    if (indices) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpuBuffer(indices).at.index)
    this.vertexArrays.set(key, { handle, pipeline: pipeline.id, buffers })
    return handle
  }

  private setDrawIndex(program: GpuProgram, index: number) {
    if (!program.drawIndex || program.drawn === index) return
    program.drawn = index
    this.gpu.uniform1ui(program.drawIndex, index)
  }

  private draw({ program, mode }: GpuPipeline, { draw }: Batch, label: string) {
    const { gpu: gl } = this
    if (draw.kind !== 'indirect') {
      this.setDrawIndex(program, 0)
      const { count, instances } = draw
      if (!count || !instances) return
      if (draw.kind === 'vertices') return gl.drawArraysInstanced(mode, 0, count, instances)
      return gl.drawElementsInstanced(mode, count, gl.UNSIGNED_INT, draw.first * 4, instances)
    }
    const { indexed, first } = draw
    const words = new Uint32Array(gpuBuffer(draw.args).at.host!.buffer)
    const stride = recordBytes(indexed) / 4
    const counts: number[] = []
    const starts: number[] = []
    const instances: number[] = []
    const many = !program.drawIndex && this.parts.extensions.multiDraw
    for (let record = first; record < first + draw.count; record++) {
      const at = record * stride
      const [count, copies, start] = [words[at]!, words[at + 1]!, words[at + 2]!]
      if (!count || !copies) continue
      must(
        !words[at + 3] && !(indexed && words[at + 4]),
        'drawBase',
        [label, 'draw', record],
        'WebGL 2 has no base vertex and no first instance, so both must be 0',
        { record: [...words.subarray(at, at + stride)] },
      )
      if (many) {
        counts.push(count)
        starts.push(indexed ? start * 4 : start)
        instances.push(copies)
        continue
      }
      this.setDrawIndex(program, record)
      if (indexed) gl.drawElementsInstanced(mode, count, gl.UNSIGNED_INT, start * 4, copies)
      else gl.drawArraysInstanced(mode, start, count, copies)
    }
    if (!many || !counts.length) return
    const { length } = counts
    if (indexed)
      many.multiDrawElementsInstancedWEBGL(
        mode,
        counts,
        0,
        gl.UNSIGNED_INT,
        starts,
        0,
        instances,
        0,
        length,
      )
    else many.multiDrawArraysInstancedWEBGL(mode, starts, 0, counts, 0, instances, 0, length)
  }

  runPresent(from: DeviceTexture, to?: Rect) {
    const { gpu: gl, state } = this
    const { width, height } = from.description
    const full = gl.drawingBufferHeight
    const area = to ?? { x: 0, y: 0, width: gl.drawingBufferWidth, height: full }
    state.framebuffer('read', this.textures.framebuffer([{ texture: from, mip: 0, layer: 0 }]))
    state.framebuffer('draw', null)
    state.scissor(null)
    // Our rows start at the top and those of a canvas at the bottom, so this copy flips.
    const filter = width === area.width && height === area.height ? gl.NEAREST : gl.LINEAR
    const [right, top] = [area.x + area.width, full - area.y]
    gl.blitFramebuffer(
      0,
      0,
      width,
      height,
      area.x,
      top,
      right,
      top - area.height,
      gl.COLOR_BUFFER_BIT,
      filter,
    )
  }
}

/** Records commands and runs them together, so that all their uniforms travel in a single
 * upload. Writes from the host keep their place among the commands. */
class Recording implements Encoder {
  private commands: Command[] = []
  private offsets: number[] = []
  private used = 0
  private open = true
  /** Resources that recorded commands use. Writing one of them runs the commands first. */
  private readonly touched = new Set<Handle>()

  constructor(
    private readonly device: Backend,
    private staging: Uint8Array<ArrayBuffer>,
  ) {}

  private assertOpen() {
    this.device.assertAlive()
    must(this.open, 'encoderClosed', ['frame'], 'The encoder was submitted or replaced')
  }

  raster(work: RasterWork): void {
    this.assertOpen()
    const { device, touched } = this
    const { label, colors, depth, batches } = work
    checkRaster(work)
    for (const { texture } of depth ? [...colors, depth] : colors) touched.add(device.textureOf(texture))
    const first = this.offsets.length
    // The bytes cannot change during this call, so batches that share them share a copy.
    const placed = new Map<Uint8Array, number>()
    batches.forEach(({ pipeline, bindings, vertices, indices, draw }, i) => {
      const path = [label, 'batches', i, 'bindings']
      const { program, description } = device.pipelineOf(pipeline)
      checkBindings(description.program, bindings, device.capabilities, path)
      for (const buffer of vertices) touched.add(device.bufferOf(buffer))
      if (indices) touched.add(device.bufferOf(indices))
      if (draw.kind === 'indirect') touched.add(device.bufferOf(draw.args))
      for (const bound of bindings)
        if (bound?.kind === 'texture') touched.add(device.textureOf(bound.texture))
        else if (bound?.kind === 'buffer') touched.add(device.bufferOf(bound.buffer))
      device.checkUnits(program, batches[i]!, path)
      for (const { source, size } of program.blocks) {
        const { bytes } = bindings[source] as Extract<Bound, { kind: 'uniform' }>
        must(
          alignTo(bytes.length, vec4Bytes) >= size,
          'uniformSize',
          [...path, source],
          'The uniform bytes are shorter than the block in the program',
          { expected: size, received: bytes.length },
        )
        let offset = placed.get(bytes)
        if (offset === undefined) placed.set(bytes, (offset = this.place(bytes)))
        this.offsets.push(offset)
      }
    })
    const { offsets } = this
    const run = () => device.runRaster(work, offsets, first)
    this.commands.push({ label, run: () => device.timer.pass(label, run) })
  }

  private place(bytes: Uint8Array): number {
    const offset = alignTo(this.used, this.device.alignment)
    const end = offset + alignTo(bytes.length, vec4Bytes)
    if (end > this.staging.length) {
      const larger = new Uint8Array(Math.max(end, this.staging.length * 2))
      larger.set(this.staging.subarray(0, this.used))
      this.staging = larger
    }
    this.staging.set(bytes, offset)
    this.staging.fill(0, offset + bytes.length, end)
    this.used = end
    return offset
  }

  compute(work: ComputeWork): void {
    throw new DeviceFault('capability', [work.label], 'WebGL 2 has no compute shaders', {
      missing: 'compute',
    })
  }

  copyTexture(from: Target, to: Target, width: number, height: number, layers = 1): void {
    this.assertOpen()
    checkTextureCopy(from, to, width, height, layers)
    const { device, touched } = this
    touched.add(device.textureOf(from.texture)).add(device.textureOf(to.texture))
    this.commands.push({
      label: to.texture.description.label + ' copy',
      run: () =>
        from.texture.description.format === to.texture.description.format
          ? device.textures.copy(from, to, width, height, layers)
          : device.painter.copyEncoded(from, to, width, height, layers),
    })
  }
  copyBuffer(from: DeviceBuffer, to: DeviceBuffer, bytes: number): void {
    this.assertOpen()
    checkBufferCopy(from, to, bytes)
    const { device, touched } = this
    const [source, target] = [device.bufferOf(from), device.bufferOf(to)]
    touched.add(source).add(target)
    this.commands.push({
      label: target.label + ' copy',
      run: () => device.buffers.copy(source, target, bytes),
    })
  }
  read(from: Target | DeviceBuffer, region?: Rect): Promise<Pixels> {
    this.assertOpen()
    const { device, touched } = this
    const area = checkRead(from, region)
    const { promise, resolve, reject } = Promise.withResolvers<Pixels>()
    // A caller that lost interest must not turn a dropped frame into an unhandled error.
    promise.catch(() => {})
    const source = isTarget(from) ? device.textureOf(from.texture) : device.bufferOf(from)
    touched.add(source)
    this.commands.push({
      label: source.label + ' read',
      run: () =>
        isTarget(from)
          ? device.reader.texture(from, area, resolve, reject)
          : device.reader.buffer(gpuBuffer(from), resolve, reject),
      fail: reject,
    })
    return promise
  }
  present(from: DeviceTexture, to?: Rect): void {
    this.assertOpen()
    const { device, touched } = this
    must(device.shows, 'surface', ['present'], 'The device was made without a canvas')
    checkPresent(from, device.capabilities)
    const { drawingBufferWidth, drawingBufferHeight } = device.gpu
    if (to) checkRegion(to, [drawingBufferWidth, drawingBufferHeight], ['present', 'to'])
    touched.add(device.textureOf(from))
    this.commands.push({
      label: 'present',
      run: () => device.timer.pass('present', () => device.runPresent(from, to)),
    })
  }

  /** Detach the current run and upload its uniforms exactly once. */
  private prepare() {
    const { device, commands, used } = this
    const { gpu: gl } = device
    this.commands = []
    this.used = 0
    this.touched.clear()
    try {
      if (used) {
        gl.bindBuffer(gl.UNIFORM_BUFFER, device.uniformBuffer)
        // New storage each time: the GPU may still read what the last upload wrote.
        gl.bufferData(gl.UNIFORM_BUFFER, this.staging, gl.STREAM_DRAW, 0, used)
      }
    } catch (error) {
      for (const { fail } of commands) fail?.(error)
      throw error
    } finally {
      this.offsets = []
    }
    return commands
  }

  /** Hands everything recorded so far to the GPU. */
  private flush() {
    const commands = this.prepare()
    let done = 0
    try {
      for (; done < commands.length; done++) {
        const { run, label } = commands[done]!
        run()
        this.device.verify(label)
      }
    } catch (error) {
      for (const { fail } of commands.slice(done)) fail?.(error)
      throw error
    }
  }

  /** Internal profiling path on an exclusive device. The caller must await completion
   * before reusing the device. Only the command schedule changes, never attachments,
   * uniform offsets, resource lifetimes or the number of encoder submissions. */
  async submitWithFences(size: number, barrier: (labels: string[], last: boolean) => Promise<void>) {
    this.assertOpen()
    if (!Number.isSafeInteger(size) || size < 1) throw Error('Invalid fence interval')
    this.open = false
    const { device } = this
    let commands: Command[] = []
    let done = 0
    try {
      commands = this.prepare()
      if (this.interrupted || !commands.length || commands.some((c) => c.fail))
        throw Error('Fenced profiling needs one uninterrupted command list without readback')
      while (done < commands.length) {
        const batch = commands.slice(done, done + size)
        for (const { run, label } of batch) {
          run()
          device.verify(label)
          done++
        }
        await barrier(
          batch.map((c) => c.label),
          done === commands.length,
        )
        device.assertAlive()
      }
      device.timer.end()
    } catch (error) {
      for (const { fail } of commands.slice(done)) fail?.(error)
      throw error
    } finally {
      device.timer.cancel()
      device.finish(this.staging)
    }
  }

  private interrupted = false
  stagesUploads = false

  /** Host work can overwrite a buffer used by an earlier pass. Snapshot its bytes
   * at the write and apply them in order rather than issuing the earlier draws
   * ahead of the first barrier. Only the exclusive profiler opts into this. */
  stageUpload(label: string, data: ArrayBufferView, apply: (bytes: Uint8Array<ArrayBuffer>) => void) {
    this.assertOpen()
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
    this.commands.push({ label: label + ' upload', run: () => apply(bytes) })
  }

  beforeWrite(resource: Handle) {
    if (this.touched.has(resource)) {
      this.interrupted = true
      this.flush()
    }
  }

  /** Forgets a frame that failed halfway, so that the next one starts clean. */
  abandon() {
    this.open = false
    const fault = new DeviceFault(
      'frameDropped',
      ['read'],
      'The frame of this readback was never submitted',
    )
    for (const { fail } of this.commands) fail?.(fault)
    this.commands = []
    this.device.timer.cancel()
    this.device.finish(this.staging)
  }

  submitPending(): void {
    this.assertOpen()
    this.flush()
    this.device.gpu.flush()
  }

  submit(): void {
    this.assertOpen()
    this.open = false
    const { device } = this
    try {
      this.flush()
      device.timer.end()
      device.gpu.flush()
    } finally {
      device.timer.cancel()
      device.finish(this.staging)
    }
  }
}
