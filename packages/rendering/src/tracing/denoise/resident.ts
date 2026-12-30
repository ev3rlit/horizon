import { bufferUsage, shaderStage, textureUsage } from '../../device/webgpu/flags'
import { fail } from '../../ir/fault'
import { encodeSpatial, spatialUniform } from './gpu'
import {
  frameState,
  leases,
  parameters,
  type ReconstructionInput,
  type FrameState,
} from './resident-state'
import { stages } from './resident-wgsl'

export type ResidentInput = ReconstructionInput & {
  /** Four vec4f per active texel in the trace kernel's row-major order, one path. */
  guides: GPUBuffer
  light: GPUBuffer
  history?: ResidentHistory
}

export type ResidentHistory = Readonly<
  FrameState & {
    /** instance, material, history age, bitset of rejected taps */
    identity: GPUTexture
    /** E and current weight, D and its second moment, I and its second moment */
    signal: GPUBuffer
    /** Filtered D and I (each with its spatial variance), before adding E. */
    layers: GPUBuffer
    dispose: () => void
  }
>

function compile(device: GPUDevice, name: keyof typeof stages) {
  const { ports, code } = stages[name]
  const entries = ports.map((kind, binding): GPUBindGroupLayoutEntry => {
    const base = { binding, visibility: shaderStage.compute }
    switch (kind) {
      case 'uniform':
        return { ...base, buffer: { type: 'uniform' } }
      case 'read':
        return { ...base, buffer: { type: 'read-only-storage' } }
      case 'write':
        return { ...base, buffer: { type: 'storage' } }
      case 'sampled':
        return { ...base, texture: { sampleType: 'unfilterable-float' } }
      case 'store':
        return { ...base, storageTexture: { format: 'rgba32float' } }
    }
  })
  const label = 'trace.denoise.' + name
  const layout = device.createBindGroupLayout({ entries })
  const pipeline = device.createComputePipeline({
    label,
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module: device.createShaderModule({ code, label }), entryPoint: 'main' },
  })
  return (encoder: GPUCommandEncoder, frame: FrameState, resources: (GPUTexture | GPUBuffer)[]) => {
    const group = device.createBindGroup({
      layout,
      entries: resources.map((item, binding) => ({
        binding,
        resource: 'createView' in item ? item.createView() : { buffer: item },
      })),
    })
    const pass = encoder.beginComputePass({ label })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.dispatchWorkgroups(Math.ceil(frame.width / 8), Math.ceil(frame.height / 8))
    pass.end()
  }
}

function kernels(device: GPUDevice) {
  return {
    unpack: compile(device, 'unpack'),
    temporal: compile(device, 'temporal'),
    resolve: compile(device, 'resolve'),
  }
}
const pipelines = new WeakMap<GPUDevice, ReturnType<typeof kernels>>()

function pool(device: GPUDevice, width: number, height: number) {
  const size = { width, height }
  const pixels = width * height
  const resources: (GPUBuffer | GPUTexture)[] = []
  let bytes = 0
  const own = <T extends GPUTexture | GPUBuffer>(resource: T) => {
    resources.push(resource)
    bytes += 'createView' in resource ? pixels * 16 : resource.size
    return resource
  }
  const destroy = () => {
    for (const item of resources) item.destroy()
    resources.length = 0
  }
  const storage = (size: number) =>
    own(
      device.createBuffer({
        size,
        usage: bufferUsage.storage | bufferUsage.copySource | bufferUsage.copyTarget,
      }),
    )
  const texture = () =>
    own(
      device.createTexture({
        size,
        format: 'rgba32float',
        usage:
          textureUsage.sampled | textureUsage.storage | textureUsage.target | textureUsage.copySource,
      }),
    )
  const slots = leases(
    () => ({
      identity: texture(),
      normal: texture(),
      signal: storage(pixels * 48),
      layers: storage(pixels * 32),
      display: texture(),
      config: own(
        device.createBuffer({ size: 112, usage: bufferUsage.uniform | bufferUsage.copyTarget }),
      ),
      reactive: undefined as GPUBuffer | undefined,
    }),
    destroy,
  )
  try {
    const empty = storage(48)
    const albedo = texture(),
      direct = texture(),
      indirect = texture()
    const next: GPUTexture[] = []
    const spacing: GPUBuffer[] = []
    return {
      device,
      width,
      height,
      slots,
      storage,
      empty,
      albedo,
      direct,
      indirect,
      next,
      destroy,
      get bytes() {
        return bytes
      },
      spatial(count: number) {
        if (count && !next.length) next.push(texture(), texture())
        while (spacing.length < count) spacing.push(own(spatialUniform(device, spacing.length)))
        return spacing.slice(0, count)
      },
    }
  } catch (error) {
    destroy()
    throw error
  }
}

type Pool = ReturnType<typeof pool>
const handles = new WeakMap<ResidentHistory, { owner: Pool; slot: ReturnType<Pool['slots']>['slot'] }>()

/** Append one complete frame to the host's encoder. No submission, polling,
 * film upload or map occurs here. Only settings and an optional veto mask
 * come from the host. Release the old lease only once
 * the host has submitted its last use; on failure release the new one. */
export function encodeDenoise(device: GPUDevice, encoder: GPUCommandEncoder, input: ResidentInput) {
  const state = frameState(input)
  const { width, height, iterations } = state
  const size = width * height * 64
  const limit = device.limits
  if (
    size > limit.maxStorageBufferBindingSize ||
    size > limit.maxBufferSize ||
    Math.max(width, height) > limit.maxTextureDimension2D ||
    limit.maxStorageBuffersPerShaderStage < 5 ||
    limit.maxStorageTexturesPerShaderStage < 3
  )
    fail('trace.capability', ['output', 'denoise'], 'Insufficient WebGPU limits for the active grid', {
      width,
      height,
      size,
      maximum: limit.maxStorageBufferBindingSize,
    })
  if (
    input.guides === input.light ||
    [input.guides, input.light].some((b) => !b || b.size !== size || !(b.usage & bufferUsage.storage))
  )
    fail('trace.guide', ['output', 'guides'], 'Expected independent full-grid light and guide storage')
  const existing = input.history && handles.get(input.history)
  const prev =
    existing &&
    existing.owner.device === device &&
    existing.owner.width === width &&
    existing.owner.height === height
      ? existing
      : undefined
  const config = parameters(input, state, prev && input.history)
  const program = pipelines.get(device) ?? kernels(device)
  pipelines.set(device, program)
  const owner = prev?.owner ?? pool(device, width, height)
  let lease: ReturnType<Pool['slots']> | undefined
  try {
    lease = owner.slots()
    const slot = lease.slot
    const { empty, albedo, direct, indirect } = owner
    const spacing = owner.spatial(iterations)
    device.queue.writeBuffer(slot.config, 0, config)
    if (input.reactive) {
      const mask = input.reactive
      const padded = Math.ceil(mask.byteLength / 4) * 4
      slot.reactive ??= owner.storage(padded)
      if (mask.byteLength === padded && mask.buffer instanceof ArrayBuffer)
        device.queue.writeBuffer(slot.reactive, 0, mask.buffer, mask.byteOffset, mask.byteLength)
      else {
        const copy = new Uint8Array(padded)
        copy.set(mask)
        device.queue.writeBuffer(slot.reactive, 0, copy)
      }
    }
    const old = prev?.slot
    program.unpack(encoder, state, [slot.config, input.guides, slot.normal, albedo])
    program.temporal(encoder, state, [
      slot.config,
      input.guides,
      input.light,
      old?.signal ?? empty,
      slot.reactive ?? empty,
      old?.identity ?? albedo,
      old?.normal ?? slot.normal,
      slot.signal,
      slot.identity,
      direct,
      indirect,
    ])
    const filtered = encodeSpatial(
      device,
      encoder,
      [direct, indirect, slot.normal, albedo, slot.identity, ...owner.next],
      spacing,
    )
    program.resolve(encoder, state, [
      slot.config,
      slot.signal,
      old?.layers ?? empty,
      slot.normal,
      ...filtered,
      slot.layers,
      slot.display,
    ])
    const release = lease.dispose
    const dispose = () => {
      handles.delete(history)
      release()
    }
    const history: ResidentHistory = Object.freeze({
      ...state,
      identity: slot.identity,
      signal: slot.signal,
      layers: slot.layers,
      dispose,
    })
    handles.set(history, { owner, slot })
    return { history, display: slot.display, bytes: owner.bytes, dispose }
  } catch (error) {
    lease?.dispose()
    if (!lease && !prev) owner.destroy()
    throw error
  }
}
