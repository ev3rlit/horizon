/** @module A device without a GPU. It checks every call like the real ones do and keeps the
 * work as data, so that a test can read what a renderer asked for. */
import type { Capabilities } from '../ir/types'
import type { Binding, Layout, LayoutField, LinkedProgram } from '../shader/types'
import type {
  Bound,
  BufferDescription,
  ComputeWork,
  Device,
  DeviceBuffer,
  DeviceDraw,
  DevicePipeline,
  DeviceTexture,
  FrameTiming,
  PipelineDescription,
  Pixels,
  RasterWork,
  Rect,
  Target,
  TextureDescription,
} from './types'
import {
  DeviceFault,
  Handle,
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
  formatInfo,
  isTarget,
  ownHandle,
  textureBytes,
  unmeasuredFrame,
  wordPixels,
} from './shared'
import { describeCapabilities, optionalFeatures } from './webgpu/capabilities'

export type RecordedTarget = Readonly<{ texture: string; mip: number; layer: number }>
export type RecordedBinding = Readonly<{ name: string }> &
  (
    | Readonly<{
        kind: 'uniform'
        bytes: readonly number[]
        values?: Readonly<Record<string, readonly number[]>>
      }>
    | Readonly<{ kind: 'texture'; texture: string; mip?: number }>
    | Readonly<{ kind: 'sampler'; sampler: Extract<Bound, { kind: 'sampler' }>['sampler'] }>
    | Readonly<{ kind: 'buffer'; buffer: string }>
    | Readonly<{ kind: 'storageTexture'; target: RecordedTarget }>
    | Readonly<{ kind: 'draw' }>
  )
export type RecordedDraw =
  | Exclude<DeviceDraw, { kind: 'indirect' }>
  | (Omit<Extract<DeviceDraw, { kind: 'indirect' }>, 'args'> & Readonly<{ args: string }>)

/** One call to the device. Resources and pipelines appear by the name they were given. */
export type RecordedCommand =
  | Readonly<{ kind: 'createTexture'; texture: string; description: TextureDescription }>
  | Readonly<{ kind: 'createBuffer'; buffer: string; description: BufferDescription }>
  | Readonly<{ kind: 'createPipeline'; pipeline: string; program: string }>
  | Readonly<{ kind: 'release'; resource: string }>
  | Readonly<{ kind: 'writeTexture'; to: RecordedTarget; region: Rect; bytes: number }>
  | Readonly<{ kind: 'writeBuffer'; buffer: string; offset: number; bytes: number }>
  | Readonly<{ kind: 'resize'; width: number; height: number }>
  | Readonly<{ kind: 'begin' | 'submit'; frame: number }>
  | Readonly<{
      kind: 'raster'
      frame: number
      label: string
      colors: readonly (RecordedTarget & Pick<RasterWork['colors'][number], 'load' | 'clear'>)[]
      depth?: RecordedTarget & Pick<NonNullable<RasterWork['depth']>, 'load' | 'clear' | 'write'>
      viewport: Rect
      scissor?: Rect
      batches: readonly Readonly<{
        pipeline: string
        bindings: readonly RecordedBinding[]
        vertices: readonly string[]
        indices?: string
        draw: RecordedDraw
      }>[]
    }>
  | Readonly<{
      kind: 'compute'
      frame: number
      label: string
      pipeline: string
      bindings: readonly RecordedBinding[]
      workgroups: readonly [number, number, number] | Readonly<{ buffer: string; offset: number }>
    }>
  | Readonly<{
      kind: 'copyTexture'
      frame: number
      from: RecordedTarget
      to: RecordedTarget
      width: number
      height: number
      layers: number
    }>
  | Readonly<{ kind: 'copyBuffer'; frame: number; from: string; to: string; bytes: number }>
  | Readonly<{ kind: 'read'; frame: number; from: RecordedTarget | string; region: Rect }>
  | Readonly<{ kind: 'present'; frame: number; from: string; to?: Rect }>

export type RecordingOptions = Readonly<{
  /** What the device claims to support. Default: `recordingCapabilities`. */
  capabilities?: Capabilities
  /** False for a device like WebGL 2, which speaks GLSL and has neither compute shaders nor
   * storage writes. */
  compute?: boolean
  language?: 'wgsl' | 'glsl'
  /** False for a device that has no canvas to show anything on. */
  surface?: boolean
  /** Supplies the result of a read. Nothing runs shaders here, so only the bytes that were
   * written or copied into a buffer are known; everything else reads as zeros without it. */
  read?: (from: RecordedTarget | string, region: Rect) => Pixels | undefined
}>
export interface RecordingDevice extends Device {
  /** Every call since the device was made, oldest first. */
  readonly commands: readonly RecordedCommand[]
  /** Names of the resources and pipelines that were made and not released. */
  readonly live: readonly string[]
  /** Size given to the last `resize`. */
  readonly surfaceSize: readonly [number, number] | null
  /** Forgets the calls so far, but not the resources. */
  clear(): void
  /** Pretends that the GPU went away. */
  lose(reason: string): void
}

/** Capabilities of a WebGPU device with the default limits and all optional features except
 * a GPU timer. */
export const recordingCapabilities: Capabilities = {
  ...describeCapabilities(
    new Set<string>(optionalFeatures.filter((name) => name !== 'timestamp-query')),
    {
      maxTextureDimension2D: 8192,
      maxTextureDimension3D: 2048,
      maxTextureArrayLayers: 256,
      maxSampledTexturesPerShaderStage: 16,
      maxSamplersPerShaderStage: 16,
      maxStorageBuffersPerShaderStage: 8,
      maxStorageTexturesPerShaderStage: 4,
      maxUniformBufferBindingSize: 65536,
      maxStorageBufferBindingSize: 134217728,
      maxBufferSize: 268435456,
      maxColorAttachments: 8,
      maxColorAttachmentBytesPerSample: 32,
    },
  ),
  backend: 'recording',
}
/** The same device without what WebGL 2 lacks. */
const drawingCapabilities: Capabilities = {
  ...recordingCapabilities,
  supports: ['reversedDepth'],
  limits: { ...recordingCapabilities.limits, storageTextures: 0 },
  formats: Object.fromEntries(
    Object.entries(recordingCapabilities.formats).map(([name, support]) => [
      name,
      { ...support, store: false },
    ]),
  ),
}

class TextureHandle extends Handle implements DeviceTexture {
  readonly bytes: number
  constructor(
    owner: object,
    id: number,
    name: string,
    readonly description: TextureDescription,
  ) {
    super(owner, id, name)
    this.bytes = textureBytes(description)
  }
}
class BufferHandle extends Handle implements DeviceBuffer {
  readonly content: Uint8Array
  /** False once a shader may have written it. */
  known = true
  constructor(
    owner: object,
    id: number,
    name: string,
    readonly description: BufferDescription,
  ) {
    super(owner, id, name)
    this.content = new Uint8Array(description.bytes)
  }
}
class PipelineHandle extends Handle implements DevicePipeline {
  constructor(
    owner: object,
    id: number,
    name: string,
    readonly description: PipelineDescription,
  ) {
    super(owner, id, name)
  }
}

function fieldValue({ type, offset, size }: LayoutField, bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const read = /i32|\di$/.test(type)
    ? (at: number) => view.getInt32(at, true)
    : /u32|\du$/.test(type)
      ? (at: number) => view.getUint32(at, true)
      : (at: number) => view.getFloat32(at, true)
  const words = Array.from({ length: size / 4 }, (_, i) => read(offset + i * 4))
  // Columns of a 3x3 matrix are padded to four words.
  return type === 'mat3x3f' ? words.filter((_, i) => i % 4 !== 3) : words
}

/** Reads the numbers of a uniform block by name. */
export const uniformValues = (layout: Layout, bytes: Uint8Array): Record<string, number[]> =>
  Object.fromEntries(layout.fields.map((field) => [field.name, fieldValue(field, bytes)]))

/** Makes a device that validates and records work instead of running it. */
export function createRecordingDevice(options: RecordingOptions = {}): RecordingDevice {
  const { compute: computes = true, surface = true } = options
  const {
    capabilities = computes ? recordingCapabilities : drawingCapabilities,
    language = computes ? 'wgsl' : 'glsl',
  } = options
  if (!computes && capabilities.supports.includes('compute'))
    throw new TypeError('The capabilities of a device without compute shaders name them')
  const owner = {}
  const live = new Map<Handle, string>()
  const commands: RecordedCommand[] = []
  const { promise: lost, resolve: announce } = Promise.withResolvers<string>()
  let count = 0
  let gone: string | undefined
  let session: object | undefined
  let drop: ((fault: DeviceFault) => void)[] = []
  let surfaceSize: readonly [number, number] | null = null
  let timing: FrameTiming | null = null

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
  const textureOf = (handle: DeviceTexture) => ownHandle(owner, handle, TextureHandle)
  const bufferOf = (handle: DeviceBuffer) => ownHandle(owner, handle, BufferHandle)
  const pipelineOf = (handle: DevicePipeline) => ownHandle(owner, handle, PipelineHandle)
  const targetOf = ({ texture, mip, layer }: Target): RecordedTarget => ({
    texture: textureOf(texture).label,
    mip,
    layer,
  })
  /** Labels repeat, for example for the copies of a history texture. */
  const nameOf = (label: string) => `${label}#${count}`
  function keep<T extends Handle>(handle: T): T {
    count++
    live.set(handle, handle.label)
    return handle
  }

  function bindingOf(binding: Binding, bound: Bound | null): RecordedBinding {
    const name = 'name' in binding ? binding.name : binding.kind
    if (!bound) return { name, kind: 'draw' }
    switch (bound.kind) {
      case 'uniform':
        return {
          name,
          kind: 'uniform',
          bytes: [...bound.bytes],
          ...(binding.kind === 'uniforms' && { values: uniformValues(binding.layout, bound.bytes) }),
        }
      case 'texture':
        return {
          name,
          kind: 'texture',
          texture: textureOf(bound.texture).label,
          ...(bound.mip !== undefined && { mip: bound.mip }),
        }
      case 'sampler':
        return { name, kind: 'sampler', sampler: { ...bound.sampler } }
      case 'buffer': {
        const buffer = bufferOf(bound.buffer)
        if (binding.kind === 'storageBuffer') buffer.known = false
        return { name, kind: 'buffer', buffer: buffer.label }
      }
      case 'storageTexture':
        return { name, kind: 'storageTexture', target: targetOf(bound.target) }
    }
  }
  const bindingsOf = (
    program: LinkedProgram,
    bound: readonly (Bound | null)[],
    path: readonly (string | number)[],
  ) => {
    checkBindings(program, bound, capabilities, path)
    return program.bindings.map((binding, i) => bindingOf(binding, bound[i]))
  }

  function raster(frame: number, work: RasterWork): RecordedCommand {
    checkRaster(work)
    const { label, colors, depth, viewport, scissor, batches } = work
    return {
      kind: 'raster',
      frame,
      label,
      colors: colors.map((color) => ({
        ...targetOf(color),
        load: color.load,
        ...(color.clear && { clear: [...color.clear] }),
      })),
      ...(depth && {
        depth: { ...targetOf(depth), load: depth.load, clear: depth.clear, write: depth.write },
      }),
      viewport: { ...viewport },
      ...(scissor && { scissor: { ...scissor } }),
      batches: batches.map(({ pipeline, bindings, vertices, indices, draw }, i) => {
        const { label: name, description } = pipelineOf(pipeline)
        return {
          pipeline: name,
          bindings: bindingsOf(description.program, bindings, [label, 'batches', i, 'bindings']),
          vertices: vertices.map((buffer) => bufferOf(buffer).label),
          ...(indices && { indices: bufferOf(indices).label }),
          draw: draw.kind === 'indirect' ? { ...draw, args: bufferOf(draw.args).label } : { ...draw },
        }
      }),
    }
  }

  function compute(frame: number, work: ComputeWork): RecordedCommand {
    checkCompute(work)
    const { label, workgroups } = work
    const pipeline = pipelineOf(work.pipeline)
    return {
      kind: 'compute',
      frame,
      label,
      pipeline: pipeline.label,
      bindings: bindingsOf(pipeline.description.program, work.bindings, [label, 'bindings']),
      workgroups:
        'buffer' in workgroups
          ? { buffer: bufferOf(workgroups.buffer).label, offset: workgroups.offset }
          : [...workgroups],
    }
  }

  function answer(from: Target | DeviceBuffer, region: Rect): Pixels {
    const supplied = options.read?.(isTarget(from) ? targetOf(from) : bufferOf(from).label, region)
    if (supplied) return supplied
    if (!isTarget(from)) {
      const buffer = bufferOf(from)
      return wordPixels(buffer.known ? buffer.content : new Uint8Array(buffer.content.length))
    }
    const { kind } = formatInfo[from.texture.description.format]
    const channels = kind === 'depth' ? 1 : 4
    const texels = region.width * region.height * channels
    return {
      width: region.width,
      height: region.height,
      channels,
      data: kind === 'uint' ? new Uint32Array(texels) : new Float32Array(texels),
    }
  }

  function abandon() {
    const fault = new DeviceFault(
      'frameDropped',
      ['read'],
      'The frame of this readback was never submitted',
    )
    drop.forEach((reject) => reject(gone === undefined ? fault : lostFault()))
    drop = []
    session = undefined
  }
  function lose(reason: string) {
    if (gone !== undefined) return
    gone = reason
    abandon()
    announce(reason)
  }

  return {
    capabilities,
    language,
    commands,
    lost,
    get live() {
      return [...live.values()]
    },
    get surfaceSize() {
      return surfaceSize
    },
    clear() {
      commands.length = 0
    },
    lose,
    createTexture(description) {
      assertPresent()
      checkTexture(description, capabilities)
      const texture = keep(new TextureHandle(owner, count, nameOf(description.label), description))
      commands.push({ kind: 'createTexture', texture: texture.label, description: { ...description } })
      return texture
    },
    writeTexture(to, region, data) {
      assertPresent()
      checkTextureWrite(to, region, data)
      commands.push({
        kind: 'writeTexture',
        to: targetOf(to),
        region: { ...region },
        bytes: data.byteLength,
      })
    },
    createBuffer(description) {
      assertPresent()
      checkBuffer(description, capabilities)
      const buffer = keep(new BufferHandle(owner, count, nameOf(description.label), description))
      commands.push({ kind: 'createBuffer', buffer: buffer.label, description: { ...description } })
      return buffer
    },
    writeBuffer(handle, offset, data) {
      assertPresent()
      checkBufferWrite(handle, offset, data)
      const buffer = bufferOf(handle)
      buffer.content.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset)
      if (data.byteLength === buffer.content.length) buffer.known = true
      commands.push({ kind: 'writeBuffer', buffer: buffer.label, offset, bytes: data.byteLength })
    },
    async createPipeline(description) {
      assertPresent()
      checkPipeline(description, capabilities, language)
      const { program } = description
      const pipeline = keep(new PipelineHandle(owner, count, nameOf(program.label), description))
      commands.push({ kind: 'createPipeline', pipeline: pipeline.label, program: program.key })
      return pipeline
    },
    release(resource) {
      if (!(resource instanceof Handle) || resource.owner !== owner)
        throw new DeviceFault('foreignHandle', [], 'The resource belongs to another device')
      if (!resource.alive) return
      resource.alive = false
      live.delete(resource)
      commands.push({ kind: 'release', resource: resource.label })
    },
    resize(width, height) {
      assertPresent()
      const most = capabilities.limits.textureSize
      if (![width, height].every((size) => Number.isInteger(size) && size > 0 && size <= most))
        throw new DeviceFault('surfaceSize', ['canvas'], 'The canvas needs a size the GPU supports', {
          size: [String(width), String(height)],
          limit: most,
        })
      surfaceSize = [width, height]
      commands.push({ kind: 'resize', width, height })
    },
    begin(frame) {
      assertPresent()
      if (session) abandon()
      const token = (session = {})
      const labels: string[] = []
      const ready: (() => void)[] = []
      commands.push({ kind: 'begin', frame })
      const assertOpen = () => {
        assertPresent()
        if (session !== token)
          throw new DeviceFault(
            'encoderClosed',
            ['frame', frame],
            'The encoder was submitted or replaced',
          )
      }
      const add = (command: RecordedCommand, label?: string) => {
        commands.push(command)
        if (label) labels.push(label)
      }
      return {
        raster(work) {
          assertOpen()
          add(raster(frame, work), work.label)
        },
        compute(work) {
          assertOpen()
          add(compute(frame, work), work.label)
        },
        copyTexture(from, to, width, height, layers = 1) {
          assertOpen()
          checkTextureCopy(from, to, width, height, layers)
          add({
            kind: 'copyTexture',
            frame,
            from: targetOf(from),
            to: targetOf(to),
            width,
            height,
            layers,
          })
        },
        copyBuffer(from, to, bytes) {
          assertOpen()
          checkBufferCopy(from, to, bytes)
          const [source, target] = [bufferOf(from), bufferOf(to)]
          target.content.set(source.content.subarray(0, bytes))
          target.known = source.known && (target.known || bytes === target.content.length)
          add({ kind: 'copyBuffer', frame, from: source.label, to: target.label, bytes })
        },
        read(from, region) {
          assertOpen()
          const area = checkRead(from, region)
          add({
            kind: 'read',
            frame,
            from: isTarget(from) ? targetOf(from) : bufferOf(from).label,
            region: { ...area },
          })
          const pixels = answer(from, area)
          const { promise, resolve, reject } = Promise.withResolvers<Pixels>()
          promise.catch(() => {})
          ready.push(() => resolve(pixels))
          drop.push(reject)
          return promise
        },
        present(from, to) {
          assertOpen()
          if (!surface)
            throw new DeviceFault('surface', ['present'], 'The device was made without a canvas')
          checkPresent(from, capabilities)
          // A canvas that nobody resized has the size HTML gives it.
          if (to) checkRegion(to, surfaceSize ?? [300, 150], ['present', 'to'])
          add(
            { kind: 'present', frame, from: textureOf(from).label, ...(to && { to: { ...to } }) },
            'present',
          )
        },
        submit() {
          assertOpen()
          commands.push({ kind: 'submit', frame })
          ready.forEach((run) => run())
          drop = []
          session = undefined
          if (labels.length) timing = unmeasuredFrame(frame, labels)
        },
      }
    },
    timing: () => timing,
    async idle() {},
    dispose() {
      lose('disposed')
      live.clear()
    },
  }
}
