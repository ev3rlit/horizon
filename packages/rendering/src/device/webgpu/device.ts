import type { TimingObservation } from '../types'
import { timingCapacity } from '../observe'
import type { Capabilities, Sampler } from '../../ir/types'
import type { LinkedProgram } from '../../shader/types'
import type {
  Bound,
  BufferDescription,
  ComputeWork,
  Device,
  DeviceBuffer,
  DevicePipeline,
  DeviceTexture,
  Encoder,
  PipelineDescription,
  Pixels,
  RasterWork,
  Rect,
  Target,
  TextureDescription,
} from '../types'
import { attempt, type Result } from '../../engine'
import {
  DeviceFault,
  Handle,
  alignTo,
  checkBindings,
  checkBuffer,
  checkBufferCopy,
  checkBufferWrite,
  checkCompute,
  checkPipeline,
  checkPresent,
  checkRaster,
  checkRead,
  checkRegion,
  checkTexture,
  checkTextureCopy,
  checkTextureWrite,
  decodePixels,
  formatInfo,
  isTarget,
  mipSize,
  ownHandle,
  recordBytes,
  samplerKey,
  samplerState,
  textureBytes,
  wordPixels,
} from '../shared'
import { describeCapabilities, optionalFeatures, raisedLimits } from './capabilities'
import { bufferUsage, mapRead, textureUsage } from './flags'
import { buildPipeline, compileModule, layoutEntries } from './pipeline'
import { createSurface, type Surface } from './present'
import { createReadbackPool } from './readback'
import { createTimer } from './timer'
import { createDrawIndices, createUniformRing, type Slice } from './uniforms'

export type WebGPUDeviceOptions = Readonly<{
  /** Where `present` shows textures. Without one the device only renders offscreen. */
  canvas?: HTMLCanvasElement | OffscreenCanvas
  powerPreference?: GPUPowerPreference
  /** `all` asks for every optional feature and limit the package can use, `core` for none
   * of them, which is what the weakest conforming GPU offers. Default `all`. */
  features?: 'all' | 'core'
  /** Attributes GPU errors to the call that caused them. Errors that the browser reports are
   * thrown from the next `begin` or `idle` either way. */
  debug?: boolean
  /** Reports the union of all nonempty pass intervals for each submission,
   * including late reports that no longer appear in `Device.timing()`. */
  onTiming?: (observation: TimingObservation) => void
  /** Maximum pending GPU timing submissions (1–64, default 4).
   * Bounds diagnostic storage only. Rendering never waits for a query slot. */
  timingCapacity?: number
}>

/** Counters for tests and tools that watch for leaks and needless work. */
export type WebGPUStatistics = Readonly<{
  bindGroups: number
  layouts: number
  samplers: number
  textures: number
  buffers: number
  submissions: number
  idleReadbacks: number
  /** Timings thrown away because they could not be true. */
  rejectedTimings: number
}>
export interface WebGPUDevice extends Device {
  readonly language: 'wgsl'
  readonly gpu: GPUDevice
  readonly statistics: WebGPUStatistics
}

class Resource extends Handle {
  /** Keys of the cached bind groups that hold this resource. */
  readonly groups = new Set<string>()
}
class TextureHandle extends Resource implements DeviceTexture {
  readonly views = new Map<string, GPUTextureView>()
  readonly bytes: number
  constructor(
    owner: object,
    id: number,
    readonly description: TextureDescription,
    readonly gpu: GPUTexture,
  ) {
    super(owner, id, description.label)
    this.bytes = textureBytes(description)
  }
}
class BufferHandle extends Resource implements DeviceBuffer {
  constructor(
    owner: object,
    id: number,
    readonly description: BufferDescription,
    readonly gpu: GPUBuffer,
  ) {
    super(owner, id, description.label)
  }
}
type Layout = Readonly<{ id: number; gpu: GPUBindGroupLayout }>
class PipelineHandle extends Resource implements DevicePipeline {
  constructor(
    owner: object,
    id: number,
    readonly description: PipelineDescription,
    readonly gpu: GPURenderPipeline | GPUComputePipeline,
    readonly layout: Layout,
  ) {
    super(owner, id, description.program.label)
  }
}
type Group = Readonly<{ gpu: GPUBindGroup; holders: readonly Resource[] }>
type Read = Readonly<{
  start: () => Promise<void>
  drop: (fault: DeviceFault) => void
}>

const compatible: Readonly<Record<TextureDescription['shape'], GPUTextureViewDimension>> = {
  '2d': '2d',
  '2d-array': '2d-array',
  '3d': '3d',
  cube: 'cube',
}

/** Opens a graphics device on WebGPU. Rejects with a `DeviceFault` when the browser or the
 * machine has none. */
export async function createWebGPUDevice(options: WebGPUDeviceOptions = {}): Promise<WebGPUDevice> {
  const timingBuffers = timingCapacity(options.timingCapacity)
  const { canvas, powerPreference = 'high-performance', features = 'all', debug = false } = options
  const none = (message: string) =>
    new DeviceFault(
      'unavailable',
      ['webgpu'],
      message,
      { secure: globalThis.isSecureContext ?? null },
      'failure',
    )
  if (typeof navigator === 'undefined' || !navigator.gpu)
    throw none('This page has no WebGPU; it needs a secure context and a browser that supports it')
  // An adapter can make one device only, so it is requested again for each of them.
  const adapter = await navigator.gpu.requestAdapter({ powerPreference })
  if (!adapter) throw none('No GPU adapter is available')
  const requested =
    features === 'all' ? optionalFeatures.filter((name) => adapter.features.has(name)) : []
  let gpu: GPUDevice
  try {
    gpu = await adapter.requestDevice({
      label: 'everlight',
      requiredFeatures: requested,
      requiredLimits:
        features === 'all'
          ? Object.fromEntries(
              // Browsers may not know the newest limits yet.
              raisedLimits.flatMap((name) =>
                name in adapter.limits ? [[name, adapter.limits[name]]] : [],
              ),
            )
          : {},
    })
  } catch (error) {
    throw none(error instanceof Error ? error.message : 'The adapter refused to make a device')
  }
  try {
    const surface = canvas ? await createSurface(gpu, canvas) : undefined
    // A default device may still carry features; only what was asked for is reported.
    const capabilities = describeCapabilities(new Set<string>(requested), gpu.limits)
    return operate(gpu, capabilities, surface, debug, options.onTiming, timingBuffers)
  } catch (error) {
    gpu.destroy()
    throw error
  }
}

/** Opens a graphics device on WebGPU and returns the fault as data instead of throwing it. */
export async function createWebGPUDeviceResult(
  options: WebGPUDeviceOptions = {},
): Promise<Result<WebGPUDevice>> {
  try {
    const device = await createWebGPUDevice(options)
    return attempt(() => device)
  } catch (error) {
    return attempt((): WebGPUDevice => {
      throw error
    })
  }
}

function operate(
  gpu: GPUDevice,
  capabilities: Capabilities,
  surface: Surface | undefined,
  debug: boolean,
  onTiming: WebGPUDeviceOptions['onTiming'],
  buffers: number,
): WebGPUDevice {
  const owner = {}
  const uniforms = createUniformRing(gpu)
  const drawIndices = createDrawIndices(gpu)
  const readbacks = createReadbackPool(gpu)
  const timer = createTimer(gpu, capabilities.supports.includes('timestamps'), { buffers, onTiming })
  const groups = new Map<string, Group>()
  const layouts = new Map<string, Layout>()
  const samplers = new Map<string, Readonly<{ id: number; gpu: GPUSampler }>>()
  /** Shaders that some pipeline is being made of, by the key of the program. The browser keeps what
   * a finished pipeline needs. */
  const modules = new Map<string, { users: number; module: Promise<GPUShaderModule> }>()
  /** Work the CPU still waits for: maps, scopes and timings. */
  const waiting = new Set<Promise<unknown>>()
  let nextId = 0
  const live = { textures: 0, buffers: 0 }
  let submissions = 0
  let gone: string | undefined
  let failure: DeviceFault | undefined

  // ---------------------------------------------------------------- errors

  const lost = gpu.lost.then((info) => {
    timer.lost()
    gone ??= info.message || info.reason
    return gone
  })
  const record = (error: GPUError, path: readonly (string | number)[] = []) => {
    // The first error explains the ones that follow from it.
    failure ??= new DeviceFault('gpu', path, error.message, { type: error.constructor.name }, 'failure')
  }
  gpu.onuncapturederror = (event) => {
    event.preventDefault()
    record(event.error)
  }
  const wait = (promise: Promise<unknown>) => {
    const settled = promise.catch(() => {}).finally(() => waiting.delete(settled))
    waiting.add(settled)
  }
  /** In debug mode, runs a call in an error scope of its own. */
  const guarded = <T>(path: readonly (string | number)[], run: () => T): T => {
    if (!debug) return run()
    gpu.pushErrorScope('out-of-memory')
    gpu.pushErrorScope('validation')
    try {
      return run()
    } finally {
      for (let i = 0; i < 2; i++) wait(gpu.popErrorScope().then((error) => error && record(error, path)))
    }
  }
  const throwFailure = () => {
    if (!failure) return
    const fault = failure
    failure = undefined
    throw fault
  }
  const lostFault = () =>
    new DeviceFault(
      'deviceLost',
      [],
      `The graphics device is gone: ${gone}`,
      { reason: gone },
      'failure',
    )
  const assertPresent = () => {
    if (gone !== undefined) throw lostFault()
  }

  // ---------------------------------------------------------------- handles

  const textureOf = (handle: DeviceTexture) => ownHandle(owner, handle, TextureHandle)
  const bufferOf = (handle: DeviceBuffer) => ownHandle(owner, handle, BufferHandle)
  const pipelineOf = (handle: DevicePipeline) => ownHandle(owner, handle, PipelineHandle)

  function viewOf(
    texture: TextureHandle,
    dimension: GPUTextureViewDimension,
    mip: number | undefined,
    layer?: number,
    layers = 1,
  ): readonly [key: string, view: GPUTextureView] {
    const range: GPUTextureViewDescriptor = {
      dimension,
      ...(mip !== undefined && { baseMipLevel: mip, mipLevelCount: 1 }),
      ...(layer !== undefined && { baseArrayLayer: layer, arrayLayerCount: layers }),
    }
    const key = `${texture.id}:${dimension}:${mip ?? '*'}:${layer ?? '*'}:${layers}`
    let view = texture.views.get(key)
    if (!view) texture.views.set(key, (view = texture.gpu.createView({ label: key, ...range })))
    return [key, view]
  }
  /** A storage binding of shape `2d` covers one layer, any other shape the rest of the mip. */
  function storageView(target: Target, shape: '2d' | '2d-array' | '3d') {
    const texture = textureOf(target.texture)
    if (shape === '3d') return viewOf(texture, '3d', target.mip)
    const layers = shape === '2d' ? 1 : texture.description.depth - target.layer
    return viewOf(texture, shape, target.mip, target.layer, layers)
  }
  const attachmentView = ({ texture, mip, layer }: Target) => {
    const handle = textureOf(texture)
    return handle.description.shape === '3d'
      ? { view: viewOf(handle, '3d', mip)[1], depthSlice: layer }
      : { view: viewOf(handle, '2d', mip, layer)[1] }
  }

  function samplerOf(sampler: Sampler) {
    const key = samplerKey(sampler)
    let entry = samplers.get(key)
    if (!entry) {
      const { filter, mip, address, anisotropy, compare } = samplerState(sampler)
      const mode = ({ clamp: 'clamp-to-edge', repeat: 'repeat', mirror: 'mirror-repeat' } as const)[
        address
      ]
      entry = {
        id: samplers.size,
        gpu: gpu.createSampler({
          label: key,
          magFilter: filter,
          minFilter: filter,
          mipmapFilter: mip,
          addressModeU: mode,
          addressModeV: mode,
          addressModeW: mode,
          maxAnisotropy: anisotropy,
          ...(compare && { compare }),
        }),
      }
      samplers.set(key, entry)
    }
    return entry
  }

  /** Programs with the same bindings share one layout, and with it their bind groups. */
  function layoutOf(program: LinkedProgram): Layout {
    const entries = layoutEntries(program)
    const key = JSON.stringify(entries)
    let layout = layouts.get(key)
    if (!layout) {
      layout = { id: layouts.size, gpu: gpu.createBindGroupLayout({ label: program.label, entries }) }
      layouts.set(key, layout)
    }
    return layout
  }

  function dropGroups(handle: Resource) {
    for (const key of handle.groups) {
      const group = groups.get(key)
      groups.delete(key)
      group?.holders.forEach((holder) => holder !== handle && holder.groups.delete(key))
    }
    handle.groups.clear()
  }

  function groupOf(key: string, holders: readonly Resource[], create: () => GPUBindGroup): GPUBindGroup {
    let group = groups.get(key)
    if (!group) {
      group = { gpu: create(), holders }
      groups.set(key, group)
      holders.forEach((holder) => holder.groups.add(key))
    }
    return group.gpu
  }

  // ---------------------------------------------------------------- one frame

  let encoder: GPUCommandEncoder | undefined
  /** Resources the pending commands use. Writing one of them has to split the commands,
   * because queue writes overtake everything that is not submitted yet. */
  const touched = new Set<Resource>()
  let doomed: (GPUTexture | GPUBuffer)[] = []
  let reads: Read[] = []
  let session: object | undefined

  const commands = () => (encoder ??= gpu.createCommandEncoder({ label: 'frame' }))

  function flush() {
    if (encoder) {
      const pending = encoder
      encoder = undefined
      uniforms.upload()
      timer.submitting()
      guarded(['frame'], () => gpu.queue.submit([pending.finish()]))
      submissions++
    }
    touched.clear()
    const started = reads
    reads = []
    started.forEach((read) => wait(read.start()))
    doomed.forEach((resource) => resource.destroy())
    doomed = []
  }

  /** Forgets a frame that failed halfway, so that the next one starts clean. */
  function abandon() {
    encoder = undefined
    uniforms.reset()
    touched.clear()
    const fault =
      gone === undefined
        ? new DeviceFault('frameDropped', ['read'], 'The frame of this readback was never submitted')
        : lostFault()
    reads.forEach((read) => read.drop(fault))
    reads = []
    doomed.forEach((resource) => resource.destroy())
    doomed = []
  }

  const beforeWrite = (handle: Resource) => {
    if (touched.has(handle)) flush()
  }

  type Slices = Map<Uint8Array, Slice>
  /** Prepares the bind group of one draw or dispatch. */
  function prepare(
    pipeline: PipelineHandle,
    bound: readonly (Bound | null)[],
    slices: Slices,
    path: readonly (string | number)[],
  ) {
    const program = pipeline.description.program
    checkBindings(program, bound, capabilities, path)
    const offsets: number[] = []
    const keys: string[] = []
    const holders = new Set<Resource>()
    const resources: (GPUBindingResource | null)[] = []
    let draw: Readonly<{ slot: number; offset: number }> | undefined

    program.bindings.forEach((binding, i) => {
      if (binding.kind === 'draw') {
        draw = { slot: i, offset: offsets.length }
        offsets.push(0)
        resources.push(null)
        return
      }
      const item = bound[i]!
      switch (item.kind) {
        case 'uniform': {
          // The same bytes are often bound by every batch of a pass.
          let slice = slices.get(item.bytes)
          if (!slice) slices.set(item.bytes, (slice = uniforms.allocate(item.bytes)))
          offsets.push(slice.offset)
          keys.push(`u${slice.page.id}:${slice.size}`)
          resources.push({ buffer: slice.page.buffer, size: slice.size })
          return
        }
        case 'texture': {
          const texture = textureOf(item.texture)
          const [key, view] = viewOf(texture, compatible[texture.description.shape], item.mip)
          holders.add(texture)
          keys.push(key)
          resources.push(view)
          return
        }
        case 'sampler': {
          const sampler = samplerOf(item.sampler)
          keys.push(`s${sampler.id}`)
          resources.push(sampler.gpu)
          return
        }
        case 'buffer': {
          const buffer = bufferOf(item.buffer)
          holders.add(buffer)
          keys.push(`b${buffer.id}`)
          resources.push({ buffer: buffer.gpu })
          return
        }
        case 'storageTexture': {
          const shape = binding.kind === 'storageTexture' ? binding.shape : '2d'
          const [key, view] = storageView(item.target, shape)
          holders.add(textureOf(item.target.texture))
          keys.push(key)
          resources.push(view)
        }
      }
    })
    const list = [...holders]
    list.forEach((holder) => touched.add(holder))
    const base = `${pipeline.layout.id}|${keys.join()}`

    /** Selects the group and offsets of one record. */
    return (pass: GPURenderPassEncoder | GPUComputePassEncoder, index: number) => {
      const at = draw && drawIndices.at(index)
      if (at) offsets[draw!.offset] = at.offset
      const group = groupOf(at ? `${base}|${at.chunk}` : base, list, () =>
        gpu.createBindGroup({
          label: program.label,
          layout: pipeline.layout.gpu,
          entries: resources.map((resource, binding) => ({
            binding,
            resource: resource ?? { buffer: at!.buffer, size: drawIndices.size },
          })),
        }),
      )
      pass.setBindGroup(0, group, offsets)
    }
  }

  function raster(work: RasterWork) {
    checkRaster(work)
    const { label, colors, depth, viewport, scissor, batches } = work
    const slices: Slices = new Map()
    const prepared = batches.map((batch, i) => {
      const pipeline = pipelineOf(batch.pipeline)
      const buffers = [...batch.vertices, ...(batch.indices ? [batch.indices] : [])].map(bufferOf)
      if (batch.draw.kind === 'indirect') buffers.push(bufferOf(batch.draw.args))
      buffers.forEach((buffer) => touched.add(buffer))
      return {
        batch,
        pipeline,
        bind: prepare(pipeline, batch.bindings, slices, [label, 'batches', i, 'bindings']),
      }
    })
    const size = mipSize((colors[0] ?? depth!).texture.description, (colors[0] ?? depth!).mip)
    const partial = scissor && (scissor.width < size[0] || scissor.height < size[1])
    const attachments = colors.map((color): GPURenderPassColorAttachment => {
      touched.add(textureOf(color.texture))
      // Clearing is the cheapest way to say that old texels do not matter, but it ignores
      // the scissor and would erase the parts drawn by earlier frames.
      const load = color.load === 'load' || (color.load === 'discard' && partial) ? 'load' : 'clear'
      return {
        ...attachmentView(color),
        loadOp: load,
        storeOp: 'store',
        ...(load === 'clear' && { clearValue: [...(color.clear ?? [0, 0, 0, 0])] }),
      }
    })
    if (depth) touched.add(textureOf(depth.texture))
    const draws = prepared.some(({ batch }) => batch.draw.count > 0)
    const timestampWrites = timer.pass(label, draws)
    const pass = commands().beginRenderPass({
      label,
      colorAttachments: attachments,
      ...(depth && {
        depthStencilAttachment: {
          view: attachmentView(depth).view,
          // Read-only depth can be sampled by the same pass.
          ...(depth.write || depth.load === 'clear'
            ? { depthLoadOp: depth.load, depthStoreOp: 'store' as const, depthClearValue: depth.clear }
            : { depthReadOnly: true }),
        },
      }),
      ...(timestampWrites && { timestampWrites }),
    })
    pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1)
    if (scissor) pass.setScissorRect(scissor.x, scissor.y, scissor.width, scissor.height)
    for (const { batch, pipeline, bind } of prepared) {
      const { draw, vertices, indices } = batch
      pass.setPipeline(pipeline.gpu as GPURenderPipeline)
      vertices.forEach((buffer, slot) => pass.setVertexBuffer(slot, bufferOf(buffer).gpu))
      if (indices) pass.setIndexBuffer(bufferOf(indices).gpu, 'uint32')
      if (draw.kind !== 'indirect') {
        bind(pass, 0)
        if (draw.kind === 'vertices') pass.draw(draw.count, draw.instances)
        else pass.drawIndexed(draw.count, draw.instances, draw.first)
        continue
      }
      const args = bufferOf(draw.args).gpu
      const stride = recordBytes(draw.indexed)
      const numbered = pipeline.description.program.bindings.some((binding) => binding.kind === 'draw')
      for (let i = 0; i < draw.count; i++) {
        const record = draw.first + i
        if (numbered || !i) bind(pass, record)
        if (draw.indexed) pass.drawIndexedIndirect(args, record * stride)
        else pass.drawIndirect(args, record * stride)
      }
    }
    pass.end()
  }

  function compute(work: ComputeWork) {
    checkCompute(work)
    const { label, workgroups, bindings } = work
    const pipeline = pipelineOf(work.pipeline)
    const bind = prepare(pipeline, bindings, new Map(), [label, 'bindings'])
    const timestampWrites = timer.pass(label)
    const pass = commands().beginComputePass({ label, ...(timestampWrites && { timestampWrites }) })
    pass.setPipeline(pipeline.gpu as GPUComputePipeline)
    bind(pass, 0)
    if ('buffer' in workgroups) {
      const buffer = bufferOf(workgroups.buffer)
      touched.add(buffer)
      pass.dispatchWorkgroupsIndirect(buffer.gpu, workgroups.offset)
      // An empty world has nothing to work on, and Chrome warns about a dispatch without groups.
    } else if (workgroups.every((count) => count > 0))
      pass.dispatchWorkgroups(...(workgroups as [number, number, number]))
    pass.end()
  }

  const place = ({ texture, mip, layer }: Target, x = 0, y = 0) => ({
    texture: textureOf(texture).gpu,
    mipLevel: mip,
    origin: [x, y, layer],
  })

  function read(from: Target | DeviceBuffer, region?: Rect): Promise<Pixels> {
    const area = checkRead(from, region)
    let bytes: number
    let copy: (staging: GPUBuffer) => void
    let decode: (data: Uint8Array) => Pixels
    if (isTarget(from)) {
      const texture = textureOf(from.texture)
      const { format } = texture.description
      const info = formatInfo[format]
      const [width, height] = mipSize(texture.description, from.mip)
      // Depth can only be copied as a whole, so its region is cut out afterwards.
      const whole = info.kind === 'depth'
      const taken = whole ? { x: 0, y: 0, width, height } : area
      const bytesPerRow = alignTo(taken.width * info.bytes, 256)
      bytes = bytesPerRow * taken.height
      touched.add(texture)
      copy = (staging) =>
        commands().copyTextureToBuffer(
          place(from, taken.x, taken.y),
          { buffer: staging, bytesPerRow, rowsPerImage: taken.height },
          [taken.width, taken.height, 1],
        )
      decode = (data) =>
        decodePixels(
          format,
          whole ? data.subarray(area.y * bytesPerRow + area.x * info.bytes) : data,
          area.width,
          area.height,
          bytesPerRow,
        )
    } else {
      const buffer = bufferOf(from)
      bytes = buffer.description.bytes
      touched.add(buffer)
      copy = (staging) => commands().copyBufferToBuffer(buffer.gpu, 0, staging, 0, bytes)
      decode = wordPixels
    }
    const staging = readbacks.take(bytes)
    copy(staging)
    const { promise, resolve, reject } = Promise.withResolvers<Pixels>()
    // A caller that lost interest must not turn a dropped frame into an unhandled error.
    promise.catch(() => {})
    reads.push({
      async start() {
        try {
          await staging.mapAsync(mapRead, 0, bytes)
        } catch (error) {
          // Maps are aborted only by the end of the device, whose reason arrives a bit later.
          if (error instanceof DOMException && error.name === 'AbortError') await lost
          const message = error instanceof Error ? error.message : 'The buffer could not be mapped'
          reject(gone === undefined ? new DeviceFault('readback', ['read'], message) : lostFault())
          return
        }
        try {
          resolve(decode(new Uint8Array(staging.getMappedRange(0, bytes))))
        } catch (error) {
          reject(error)
        }
        staging.unmap()
        readbacks.give(staging)
      },
      drop(fault) {
        reject(fault)
        readbacks.give(staging)
      },
    })
    return promise
  }

  function present(from: DeviceTexture, to?: Rect) {
    if (!surface) throw new DeviceFault('surface', ['present'], 'The device was made without a canvas')
    checkPresent(from, capabilities)
    const texture = textureOf(from)
    const target = surface.context.getCurrentTexture()
    if (to) checkRegion(to, [target.width, target.height], ['present', 'to'])
    const area = to ?? { x: 0, y: 0, width: target.width, height: target.height }
    const same = area.width === texture.description.width && area.height === texture.description.height
    const sampler = samplerOf({ filter: same ? 'nearest' : 'linear' })
    const [key, view] = viewOf(texture, '2d', 0)
    const group = groupOf(`present|${key}|${sampler.id}`, [texture], () =>
      gpu.createBindGroup({
        label: 'present',
        layout: surface.layout,
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: sampler.gpu },
        ],
      }),
    )
    touched.add(texture)
    const timestampWrites = timer.pass('present')
    const pass = commands().beginRenderPass({
      label: 'present',
      colorAttachments: [
        {
          view: target.createView(),
          // The canvas gives the same texture until the browser shows it, so views add up.
          loadOp: to ? 'load' : 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 1],
        },
      ],
      ...(timestampWrites && { timestampWrites }),
    })
    pass.setPipeline(surface.pipeline)
    pass.setViewport(area.x, area.y, area.width, area.height, 0, 1)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
  }

  function begin(frame: number): Encoder {
    assertPresent()
    throwFailure()
    if (session) abandon()
    // Commands left over from a write in between belong to nobody.
    const token = (session = {})
    timer.begin(frame)
    readbacks.tick()
    const active =
      <A extends unknown[], R>(run: (...input: A) => R) =>
      (...input: A): R => {
        assertPresent()
        if (session !== token)
          throw new DeviceFault(
            'encoderClosed',
            ['frame', frame],
            'The encoder was submitted or replaced',
          )
        return run(...input)
      }
    return {
      raster: active((work) => guarded([work.label], () => raster(work))),
      compute: active((work) => guarded([work.label], () => compute(work))),
      copyTexture: active((from, to, width, height, layers = 1) => {
        checkTextureCopy(from, to, width, height, layers)
        touched.add(textureOf(from.texture)).add(textureOf(to.texture))
        commands().copyTextureToTexture(place(from), place(to), [width, height, layers])
      }),
      copyBuffer: active((from, to, bytes) => {
        checkBufferCopy(from, to, bytes)
        const [source, target] = [bufferOf(from), bufferOf(to)]
        touched.add(source).add(target)
        commands().copyBufferToBuffer(source.gpu, 0, target.gpu, 0, bytes)
      }),
      read: active(read),
      present: active(present),
      submitPending: active(flush),
      submit: active(() => {
        // The last pass may already be on its way if a write split the frame.
        if (timer.started) timer.resolve(commands())
        else timer.submitting()
        flush()
        wait(timer.collect())
        session = undefined
      }),
    }
  }

  // ---------------------------------------------------------------- the device

  return {
    capabilities,
    language: 'wgsl',
    gpu,
    get statistics() {
      return {
        bindGroups: groups.size,
        layouts: layouts.size,
        samplers: samplers.size,
        ...live,
        submissions,
        idleReadbacks: readbacks.idle,
        rejectedTimings: timer.dropped,
      }
    },
    createTexture(description) {
      assertPresent()
      checkTexture(description, capabilities)
      const { label, format, shape, width, height, depth, mips, store, render } = description
      const texture = guarded([label], () =>
        gpu.createTexture({
          label,
          format,
          dimension: shape === '3d' ? '3d' : '2d',
          size: [width, height, depth],
          mipLevelCount: mips,
          usage:
            textureUsage.sampled |
            textureUsage.copySource |
            textureUsage.copyTarget |
            (render ? textureUsage.target : 0) |
            (store ? textureUsage.storage : 0),
        }),
      )
      live.textures++
      return new TextureHandle(owner, nextId++, description, texture)
    },
    writeTexture(to, region, data) {
      assertPresent()
      checkTextureWrite(to, region, data)
      const texture = textureOf(to.texture)
      beforeWrite(texture)
      const bytesPerRow = region.width * formatInfo[texture.description.format].bytes
      guarded([texture.description.label, 'write'], () =>
        gpu.queue.writeTexture(
          place(to, region.x, region.y),
          data as ArrayBufferView<ArrayBuffer>,
          { bytesPerRow, rowsPerImage: region.height },
          [region.width, region.height, 1],
        ),
      )
    },
    createBuffer(description) {
      assertPresent()
      checkBuffer(description, capabilities)
      const { label, bytes, usage } = description
      const flags = usage.reduce<number>(
        (bits, name) => bits | bufferUsage[name],
        bufferUsage.copySource | bufferUsage.copyTarget,
      )
      const buffer = guarded([label], () => gpu.createBuffer({ label, size: bytes, usage: flags }))
      live.buffers++
      return new BufferHandle(owner, nextId++, description, buffer)
    },
    writeBuffer(handle, offset, data) {
      assertPresent()
      checkBufferWrite(handle, offset, data)
      const buffer = bufferOf(handle)
      if (!data.byteLength) return
      beforeWrite(buffer)
      gpu.queue.writeBuffer(
        buffer.gpu,
        offset,
        data.buffer as ArrayBuffer,
        data.byteOffset,
        data.byteLength,
      )
    },
    async createPipeline(description) {
      assertPresent()
      checkPipeline(description, capabilities, 'wgsl')
      const { program } = description
      const layout = layoutOf(program)
      const shader = modules.get(program.key) ?? { users: 0, module: compileModule(gpu, program) }
      modules.set(program.key, shader)
      shader.users++
      try {
        const pipeline = await buildPipeline(gpu, description, await shader.module, layout.gpu)
        // A lost device pretends to succeed.
        assertPresent()
        return new PipelineHandle(owner, nextId++, description, pipeline, layout)
      } finally {
        if (!--shader.users) modules.delete(program.key)
      }
    },
    release(resource) {
      if (!(resource instanceof Resource) || resource.owner !== owner)
        throw new DeviceFault('foreignHandle', [], 'The resource belongs to another device')
      if (!resource.alive) return
      resource.alive = false
      dropGroups(resource)
      if (resource instanceof PipelineHandle) return
      if (resource instanceof TextureHandle) {
        resource.views.clear()
        live.textures--
      } else live.buffers--
      const native = (resource as TextureHandle | BufferHandle).gpu
      // Destroying it now would invalidate commands that are waiting to be submitted.
      if (touched.has(resource)) doomed.push(native)
      else native.destroy()
    },
    resize(width, height) {
      assertPresent()
      const most = capabilities.limits.textureSize
      if (![width, height].every((size) => Number.isInteger(size) && size > 0 && size <= most))
        throw new DeviceFault('surfaceSize', ['canvas'], 'The canvas needs a size the GPU supports', {
          size: [String(width), String(height)],
          limit: most,
        })
      const target = surface?.context.canvas
      if (!target || (target.width === width && target.height === height)) return
      target.width = width
      target.height = height
    },
    begin,
    timing: () => timer.latest,
    async idle() {
      if (gone === undefined) await gpu.queue.onSubmittedWorkDone()
      while (waiting.size) await Promise.all(waiting)
      throwFailure()
    },
    lost,
    dispose() {
      if (gone === undefined) {
        timer.lost()
        gone = 'disposed'
        abandon()
        surface?.context.unconfigure()
      }
      groups.clear()
      session = undefined
      gpu.destroy()
    },
  }
}
